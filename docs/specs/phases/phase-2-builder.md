# Faz 2 — Form builder

**Büyüklük:** XL · **Önkoşul:** Faz 1 çıkış kapısı · **Çıkış kapısı:** iki editör ve AI aynı formu eş zamanlı, çakışmasız düzenliyor; form yayınlanıyor ve versiyonlanıyor.

## 0. Hedef

Sürükle-bırak ve AI'ın aynı command bus üzerinde çalıştığı, canlı ortak düzenlemeli, versiyonlu, kural editörlü bir form builder. Bu fazda doldurma (runtime) yoktur; builder'ın "Önizleme" modu engine'i tarayıcıda çalıştırarak formu dolduruluyormuş gibi gösterir.

## 1. Kapsam

**Dahil:** op modeli ve dönüşüm (OT-lite), draft servisi, realtime kanal, istemci store'u ve undo/redo, renderer'ın tasarım modu, `core-fields` / `core-display` / `core-validators` eklentileri (runtime renderer + inspector), builder arayüzü (palet, canvas, outline, sayfalar, inspector, kural editörü, mantık grafiği, önizleme ve what-if), yayın ve versiyonlar, diff, bloklar, şablonlar, yorumlar, AI gateway iskeleti ve builder AI'ı (sıfırdan üretim, Cmd+K, sohbet, diff onayı), form listesi.

**Hariç:** gerçek doldurma, linkler, dosya yükleme (Faz 3), Baskı görünümü ve PDF (Faz 4), kağıttan dijitale ve gelişmiş AI (Faz 5).

## 2. Tasarım

### 2.1 Op modeli

`packages/builder-core/src/ops/types.ts` — builder-core **izomorfiktir**; sunucu aynı `apply` ve `transform` kodunu kullanır.

```ts
type ParentRef = { page: PageId } | { node: NodeId }

type Op =
  | { kind: 'node.insert'; parent: ParentRef; index: number; node: Node; descendants: Node[] }   // alt ağaç ile birlikte
  | { kind: 'node.delete'; nodeId: NodeId }                                                    // alt ağacı siler
  | { kind: 'node.move'; nodeId: NodeId; parent: ParentRef; index: number }
  | { kind: 'node.set'; nodeId: NodeId; path: NodePath; value: unknown }
  | { kind: 'node.unset'; nodeId: NodeId; path: NodePath }
  | { kind: 'node.changeType'; nodeId: NodeId; type: NodeType; typeVersion: number; props: Record<string, unknown> }
  | { kind: 'page.insert'; index: number; page: Page; nodes?: Node[] }                       // geri almada sayfa ağacı dahil
  | { kind: 'page.delete'; pageId: PageId }                                                    // içindeki node'larla birlikte
  | { kind: 'page.move'; pageId: PageId; index: number }
  | { kind: 'page.set'; pageId: PageId; path: PagePath; value: unknown }
  | { kind: 'page.unset'; pageId: PageId; path: PagePath }
  | { kind: 'form.set'; path: FormPath; value: unknown }                                       // settings, print, submit
  | { kind: 'form.locale.add'; locale: Locale }
  | { kind: 'form.unset'; path: FormPath }
  | { kind: 'variable.upsert'; variable: Variable; index?: number }
  | { kind: 'variable.delete'; name: string }

type NodePath =                                  // izin verilen yollar (vld ile doğrulanır)
  | ['key'] | ['label', Locale?] | ['description', Locale?] | ['help', Locale?] | ['placeholder', Locale?]
  | ['props', ...string[]] | ['layout', 'span' | 'start' | 'newRow']
  | ['logic'] | ['logic', 'visible' | 'enabled' | 'required' | 'readonly' | 'value' | 'default']
  | ['validations'] | ['print'] | ['print', 'hidden' | 'label' | 'pageBreakBefore' | 'keepTogether']
  | ['print', 'label', Locale]
  | ['sensitive'] | ['analytics'] | ['analytics', 'exclude'] | ['blockRef'] | ['blockRef', 'detached']
type PagePath = ['title', Locale?] | ['description', Locale?] | ['visible'] | ['next']
type FormPath = ['settings' | 'print' | 'submit', ...string[]]
// id, kind, type, children op ile doğrudan yazılamaz.

interface OpEnvelope { opId: string; op: Op }
interface Transaction {
  txId: string
  baseRev: number                               // istemcinin gördüğü son rev
  source: 'user' | 'ai' | 'mcp' | 'system' | 'import'
  mode?: 'compensation' | 'exact'              // baseRev güncel olmalı
  label?: string                                // geçmiş ve undo menüsü için: "3 alan eklendi"
  ops: OpEnvelope[]
}
```

**apply(schema, op) → Result<{ schema, inverse: Op[] }, OpError>**: saf fonksiyon; yapısal paylaşımla yeni şema üretir. Her op uygulanmadan önce doğrulanır (hedef var mı, döngü yok mu — bir node kendi torununa taşınamaz —, `node.set` değeri ilgili alt şemaya uyuyor mu: `props` için tipin `propsSchema`'sının ilgili alt yolu, `logic.*` için string/boolean). Uygulama sonrası şema geçerliliği yapısal düzeyde korunur (orphan oluşmaz).

Ekleme dizini `0..uzunluk` aralığındadır. Taşımada dizin kaynak çıkarıldıktan sonraki listeyi hedefler. Silinen sayfanın ağacı ve silinen değişkenin dizini ters işlemde korunur. Başka bir sayfanın dallanma hedefi olan sayfa, o bağlantılar düzenlenene kadar silinemez.

Yollar JSON nesnelerinin kendi alanlarını izler. Diziler bütün olarak güncellenir. `set` gereken eksik nesneyi oluşturabilir. Ters işlem eksik alanı geri getirir veya önceki değeri aynı yola yazar. Tip değişimi node `kind` değerini korur ve iki tip sürümünün kayıtlı şemalarını kullanır. Kayıt defterinde bulunmayan bir tipin genel node verisi içe alınabilir. O tipe ait `props` değiştirme işlemi kayıtlı şema ister. Bkz. [ADR 0134](../../adr/0134-reversible-builder-operations.md).

### 2.2 Dönüşüm (OT-lite) kuralları

Sunucu otoritedir. Gelen transaction `baseRev`'e göre, `baseRev`'den sonra işlenmiş op'lar (eş zamanlı küme C) üzerinden dönüştürülür. `transform(base, op, against, registry?)` bir çifti, `transformTx(base, tx, concurrent, registry?)` atomik bir işlem grubunu, `rebase(base, baseRev, pending, remote, registry?, settled?)` iyimser kuyruğu dönüştürür. Sonuç kabul edilen op’u, tekrar silmede `null` veya gerekçeli ret taşır. Konum ve alt ağaç bilgisi `base` ve uygulanmış işlemlerden çıkarılır. Bkz. [ADR 0135](../../adr/0135-authoritative-builder-transform.md).

| Gelen | C içinde | Sonuç |
| --- | --- | --- |
| `node.set/unset/changeType` X | `node.delete` X (veya atası) | Düşer → tx reddi `target_deleted` |
| `node.set/unset` X yolu `validations` | X'in doğrulama listesi değişti | Eski listeye dayanan tx `revision_changed` ile reddedilir |
| `node.set` X yol P | `node.set` X yol P veya önek/uzantı | Gelen uygulanır (sunucu sırasında son yazan kazanır) |
| `node.insert` parent Y idx i | `node.delete` Y | Ret `parent_deleted` |
| `node.insert` parent Y idx i | Y'ye `insert/move` idx ≤ i | i + 1 |
| `node.insert` parent Y idx i | Y'den `delete/move-out` idx < i | i − 1 |
| `node.move` X → Y | X veya Y silinmiş | Ret |
| `node.move` X → Y | Y artık X'in torunu | Ret `cycle` |
| `node.delete` X | X zaten silinmiş | No-op |
| `page.*` | aynı mantık, sayfa listesi üzerinde | |
| `form.set/unset` P | `form.set/unset` P | Gelen uygulanır |
| `form.locale.add` L | L kullanılabilir dillerde var | No-op |
| `form.locale.add` L | Kullanılabilir diller değişti | Güncel listenin sonuna L eklenir |

Transaction atomiktir: bir op reddedilirse tüm transaction reddedilir ve istemci bunu kullanıcıya bildirir (`"Bu alan sen düzenlerken silindi"`). İstemci, kendi bekleyen transaction'larını gelen uzak op'lar üzerine **aynı transform fonksiyonlarıyla** yeniden tabanlar.

Uzak geçmiş `{ rev, txId, opId, op }` kayıtlarından oluşur ve `baseRev + 1` ile başlayan kesintisiz sırada verilir. Boşluk yeniden eşitleme gerektirir. Geçmiş işlem gruplarının arasında bölünür. Aynı aralığa gelen sunucu eklemesi önce gelir. Taşıma hedefi iki tarafta da kaynağın çıkarıldığı listeye göre hesaplanır.

İstemci işlemleri kuyruk sırasıyla oluşturur ve baştaki grubu gönderir. Sunucu geçmişinde görülen grup, kendi son revizyonunda kuyruktan düşer. Sonraki uzak işlemler, bekleyen düzenlemelere bu onaydan sonra uygulanır. İstemci, sonucu ret veya boş kabul olan grupların kimliklerini `settled` ile bildirir. Reddedilen grubun ardındaki yerel düzenlemeler yeni tabana ayrı ayrı uygulanır. Değişkenlerde aynı ad üzerindeki yazılar sunucu sırasını izler. Zaten var olan değişkenin konumu, değer güncellenirken korunur.

**Yakınsama özelliği:** Üç istemcinin rastgele op dizileri, rastgele gecikmelerle sunucudan geçtikten sonra tüm istemcilerin şeması sunucunun şemasına eşittir.

### 2.3 Draft servisi (sunucu)

- `POST /forms/:id/ops` ve WebSocket `tx` mesajı aynı `drafts.submitTransaction(formId, tx, actor)` fonksiyonuna gider.
- Form satırı tenant kapsamında kilitlenir. `form_transactions` tekrar teslimi saptar. Sunucu geçerli taslaktan art arda kaydedilmiş ters op'larla `baseRev` şemasına döner ve aynı `builder-core` dönüşümünü kullanır. `form.ops.beforeApply` sonrasında kabul edilen op'lar baştan uygulanır. Op satırları, işlem makbuzu ve yeni taslak tek DB transaction'ında yazılır. `pg_notify('wf_form', '<formId>:<rev>')` aynı transaction içinde çağrılır ve commit'te teslim edilir.
- `baseRev` veya `sinceRev` sunucudan ilerideyse, 1.000 revizyondan fazla gerideyse, geçmiş eksikse veya bir işlem grubunun ortasına denk geliyorsa `409 conflict.resync_required` döner. Uygulanmış veya tamamen reddedilmiş işlem grubunun makbuzu aynı doğrulanmış aktöre ilk sonucu döndürür.
- Tenant'a etkin eklentiler mevcut DB transaction'ında çözülür. Alan tipi doğrulaması kayıtlı tip ve sürümle yapılır. Eski sürüm, mevcut eklenti göçüyle doğrulanabiliyorsa taslak işlemleri bu prop'ları saklayabilir. Hook, mevcut op kimliklerini ve sırasını koruyarak op gövdesini değiştirebilir. Bir hook hatası tüm yazımı geri alır. Bkz. [ADR 0137](../../adr/0137-persisted-draft-transactions.md) ve [ADR 0243](../../adr/0243-change-field-type.md).
- `mode: 'compensation'`, form satırı kilitliyken `baseRev` eşitliği ister. Araya işlem girdiyse `revision_changed` ret makbuzu yazılır. Hook böyle bir grubu veto edebilir. Op gövdesini değiştirirse grup `compensation_modified` ile reddedilir. Bkz. [ADR 0143](../../adr/0143-builder-undo-redo.md).
- `mode: 'exact'` kullanıcı onayındaki revizyona bağlı grubu taşır. Sunucu aynı revizyonu ve değişmemiş hook çıktısını arar. İstemci yerel kuyruk boşken grubu oluşturur ve değişen uzak revizyonda tekrar kurmaz. Kabul edilen grup olağan geri alma geçmişine girer. Bkz. [ADR 0268](../../adr/0268-exact-draft-revision.md).
- Op log kırpma: kurulumda açılırsa, en son yayının kapsadığı ve son 1.000 revizyonun dışında kalan 30 günden eski tam işlem grupları `form_ops`'un başından silinir. Makbuzlar, yayın sürümleri ve güncel taslak korunur. Bkz. [ADR 0139](../../adr/0139-draft-history-retention.md).

### 2.4 Realtime protokolü

WebSocket `wss://<host>/api/v1/realtime`, UTF-8 JSON metin mesajları kullanır. Her mesaj bir `t` alanı taşır ve 1 MiB ile sınırlıdır. İstemci ve sunucu mesajlarını `@wrongform/builder-core` içindeki ortak vld şemaları doğrular. Bkz. [ADR 0144](../../adr/0144-realtime-draft-protocol.md).

İstemci → sunucu:

| `t` | Alanlar | Not |
| --- | --- | --- |
| `join` | `formId`, `sinceRev` | Yetki: `forms:read`; düzenleme için `forms:edit` |
| `tx` | `formId`, `baseRev`, `tx` | Taslak HTTP isteğiyle aynı `baseRev` ve `tx` gövdesi |
| `presence` | `formId`, `selection: NodeId[]`, `view: 'design' \| 'logic' \| 'preview'`, `pageId?` | Bağlantı başına en fazla 10/sn, en fazla 64 seçili öğe |
| `leave` | `formId` | |
| `ping` | — | 25 sn'de bir |

Sunucu → istemci:

| `t` | Alanlar |
| --- | --- |
| `joined` | `formId`, `rev`, `missed: RevisionedOp[]`, `members: PresenceMember[]` |
| `ops` | `formId`, `rev`, `items: RevisionedOp[]` — gönderen dahil herkese |
| `ack` | `formId`, `txId`, `receipt: DraftReceipt` |
| `reject` | `formId`, `txId`, `code` |
| `presence` | `formId`, `members: PresenceMember[]` |
| `comment` | `formId`, `commentId` — yorum listesini yeniden oku |
| `resync` | `formId` — istemci draft'ı HTTP ile yeniden çeker |
| `error` | `code`, `formId?` |
| `pong` | `ping` yanıtı |

`RevisionedOp` ve `DraftReceipt`, `07 §4.4` ile aynı biçimdedir. Geçmiş mesajı artan, kesintisiz en çok 1.000 satır taşır ve `rev` ile biter. Makbuz bir grubun sonuçlarını, boş kabulünü ve `revision_changed` gibi op retlerini taşır. `reject` makbuz oluşmadan dönen istek hatasını bildirir. `PresenceMember`, `connectionId`, `userId`, `displayName`, `selection`, `view` ve isteğe bağlı `pageId` taşır. Bağlantı kimliği her sokete ait `wsc_` önekli ULID'dir.

Çok süreçli kurulumda her API süreci `LISTEN wf_form` ve `LISTEN wf_presence` yapar. `wf_form` bildirimi `formId:rev` veya `formId:commentId` taşır. Yorum bildirimi yetki yeniden denetlendikten sonra `comment` çerçevesiyle iletilir. Bkz. [ADR 0257](../../adr/0257-comment-realtime-refresh.md). Süreç op'ları DB'den okuyup kendi bağlı istemcilerine yayar. Presence, katılmış bağlantılar için bellekte tutulur ve `wf_presence` üzerinde şifreli, en çok 6 KiB bildirimlerle paylaşılır. Aktif bağlantılar 4 sn'de bir yenilenir. Uzak kayıt 10 sn'de sona erer ve normal ayrılış hemen iletilir. İlk `joined`, o anda bilinen üyeleri taşır. Sonraki bildirimler uzak üyeleri tamamlar. İstemciye oturumun erişebildiği formda en fazla 256 bağlantı iletilir. Bkz. [ADR 0154](../../adr/0154-distributed-builder-presence.md).

### 2.5 İstemci store'u (`builder-core/client`)

```ts
interface BuilderStore {
  getSnapshot(): { schema: FormSchema; rev: number; pending: Transaction[]; selection: NodeId[] }
  dispatch(ops: Op[], meta?: { label?: string; source?: Transaction['source'] }): void   // iyimser uygulama + kuyruk
  undo(): void; redo(): void; canUndo(): boolean; canRedo(): boolean
  select(ids: NodeId[], mode?: 'replace' | 'add' | 'toggle'): void
  copy(): ClipboardPayload; paste(payload: ClipboardPayload, target: ParentRef, index: number): void
  subscribe(fn: () => void): () => void          // React useSyncExternalStore ile
  connect(transport: BuilderTransport): () => void // WebSocket, yoksa HTTP polling (5 sn)
  disconnect(): void
}
```

- **İyimser uygulama:** `dispatch` op'ları yerel şemaya hemen uygular, transaction'ı `pending` kuyruğuna koyar, transport üzerinden gönderir.
- **Uzak op'lar:** onaylanmış şema (`confirmed`) üzerine uygulanır; `pending` transaction'lar yeniden tabanlanıp tekrar uygulanır (görünen şema = confirmed + rebased pending).
- **Bağlantı:** Store, `getOps(sinceRev, signal)` ve `submit(tx, signal)` sağlayan bir transport alır. Transport'un isteğe bağlı değişiklik bildirimi, store'dan kesintisiz geçmiş istemesini tetikler. Uçuşta bir transaction bulunur. Bağlantı yanıt alınmadan kesilirse, yeni bağlantı aynı kimliği ve aynı gövdeyi gönderir. Eksik geçmiş `resync_required` olarak bildirilir ve yerel kuyruk korunur. Bkz. [ADR 0140](../../adr/0140-builder-store-sync.md).
- **HTTP eşitlemesi:** `createHttpBuilderTransport` tenant kimliğiyle aynı origin'deki form API'sini kullanır. Beş saniyede bir geçmişi sorgular ve geçici erişim hatasından sonra aynı gönderimi dener. Yeniden eşitlemede `GET /draft` ile güncel snapshot alınır. Doğrulanmış makbuzlar işlenir. Kalan yerel işlemler oturum belleğindeki `snapshot.recovery` içinde eski görünümle birlikte saklanır. Sonucu belirsiz bir gönderim `uncertainTxId` olarak kaydedilir. Bkz. [ADR 0141](../../adr/0141-builder-http-resync.md).
- **WebSocket eşitlemesi:** `createWebSocketBuilderTransport` aynı origin'de store'un son bildirdiği revizyondan katılır. `joined` ve `ops` mesajlarındaki kesintisiz geçmiş 1 MiB bellekte tutulur. Eksik veri ve bağlantı sorunlarında mevcut HTTP taşıması kullanılır. HTTP polling, canlı katılım başarısız veya bağlantı kapalıyken sürer. Uzak `resync`, store'un aynı HTTP snapshot kurtarmasını tetikler. Bkz. [ADR 0155](../../adr/0155-builder-websocket-transport.md).
- **Canlı işlem ve presence:** Katılmış bağlantı transaction göndererek makbuz bekler. Bağlantı koparsa veya makbuz beş saniyede gelmezse aynı işlem kimliği ve gövdesi HTTP'ye aktarılır. `conflict.resync_required` mevcut snapshot kurtarmasını kullanır. Presence listesi `joined` ve `presence` mesajlarından gelir, bağlantı kaybında boşalır ve yeniden katılışta güncel çevrimiçi listeyi alır. Seçim ve görünüm gönderimleri 100 ms aralıkla son güncellemeye birleştirilir.
- **Seçim:** `replace`, `add` ve `toggle` kipleri görünür taslakta bulunan node kimliklerini kullanır. Silinen kimlikler seçimden düşer. Store snapshot referansı iki değişiklik arasında sabittir.
- **Undo/redo:** `@oxog/statekeeper` command stratejisi, bu store'dan gönderilip kabul edilen `user` ve onaylı `ai` işlemlerinin tersini saklar. Ters op'lar güncel şema üzerinde çalışır. Araya giren yazıyla çakışan veya güncel şemada uygulanamayan op'lar atlanır ve `onHistoryConflict` hangi op'ların atlandığını bildirir. Kalanlar `mode: 'compensation'` ve `Geri al: …` ya da `Yinele: …` etiketiyle yeni bir transaction olur. Redo, kabul edilen undo op'larının tersinden üretilir. Kuyruk boşken komut seçilir ve geçmiş boşluğunda komut geçmişi sıfırlanır. Bkz. [ADR 0143](../../adr/0143-builder-undo-redo.md).
- **Pano:** `ClipboardPayload = { kind: 'wrongform/nodes', version: 1, fragment: BlockFragment, sourceRepeats?: Record<NodeId, NodeId[]> }`. Seçilen alt ağaçlar form sırasıyla kopyalanır. Birlikte seçilen ata ve torun tek alt ağaç olarak alınır. `sourceRepeats`, her fragment kökü için varsa en yakın iki kaynak repeat kimliğini içerir. ClipboardEvent üzerinden JSON ve düz metin etiketler yazılır. Yapıştırma yeni kimlikler üretir, hedef kapsamdaki anahtarları ayırır ve bütün eklemeleri tek transaction'a koyar. Bkz. [ADR 0142](../../adr/0142-builder-clipboard.md).

### 2.6 Builder arayüzü

- Tuvalde sayfa şeridi ve form araçları ayrı gruplardır. Form araçları dar genişlikte birlikte sarılır. Üst çubuk, AI eylemleri açıkken form başlığının görünürlüğünü korur. Bkz. [ADR 1284](../../adr/1284-group-form-editor-tools.md).
- Oturumu açık kullanıcının giriş bağlantısından dönüşü sunucudan güncel belgeyi ve tenant çalışma zamanı modüllerini yükler. Düzenleyici paketi veya eklenti modülleri yüklenemezse görünür bir kurtarma ekranı sunulur. Kullanıcı aynı formu güncel sayfayla yeniden açabilir veya ayrıntılara dönebilir. Bkz. [ADR 0279](../../adr/0279-editor-load-recovery.md). Üretim editörü, başlangıç belgesindeki form ve tenant kimlikleri eşleştiğinde hazır eklenti haritasını kullanır. Diğer açılışlarda çalışma zamanı haritasını kanonik form adresinden yükler. Bkz. [ADR 0298](../../adr/0298-editor-inline-runtime-map.md). Üretimde eklenti adresi içeriğinin SHA-256 özetini içerir. Bkz. [ADR 0322](../../adr/0322-browser-plugin-content-address.md). Hata ekranı paket, eklenti, form bilgisi, taslak ve gösterim sorunlarına uygun açıklama verir. Bkz. [ADR 0283](../../adr/0283-editor-canonical-document.md).
- Oturum ve düzenleyici erişimi doğrulandıktan sonra düzenleyici kodu ve taslak yüklenirken aynı duyarlı açılış görünümü gösterilir. Durum metni Türkçe ve İngilizce duyurulur. Form ayrıntıları bağlantısı çalışır. Yer tutucular ekran okuyuculardan gizlenir. Bkz. [ADR 0685](../../adr/0685-editor-loading-view.md).
- Düzenleyici ve önizleme paketi, form bilgisi, katalog, alan eklentileri ve taslak okuma adımlarına ayrı ayrı 15 saniye verilir. Süre dolduğunda desteklenen istek iptal edilir ve adımın kurtarma ekranı açılır. Geç tamamlanan işlem kurtarma ekranını değiştirmez. Bkz. [ADR 1601](../../adr/1601-bound-form-editor-startup.md).
- Tam önizleme ve yönetim yanıt düzenleyicisi betik kaynaklarını ve WebAssembly hazırlığını ayrı ayrı 15 saniyeyle sınırlar. Yanıt düzenleyicisinde veri isteği yeniden denenebilir. Modül veya betik çalışma zamanı açılmazsa tekrar deneme belgeyi yeniler. Bkz. [ADR 1613](../../adr/1613-bound-admin-script-preview-startup.md).
- Tasarım tuvalindeki alan kartlarının sağ üst köşesindeki seçim ve taşıma düğmeleri için yalnız etiket satırında yer ayrılır. Alanın denetimi ve açıklaması kart genişliğini kullanır. Bkz. [ADR 0686](../../adr/0686-design-field-card-width.md).

```
┌──────────┬──────────────────────────────────────────────┬──────────────┐
│ Palet    │ Üst çubuk: form adı · görünüm sekmeleri ·     │ Inspector    │
│ (ara)    │ presence avatarları · undo/redo · yayınla      │ Genel        │
│          ├──────────────────────────────────────────────┤ Doğrulama    │
│ Outline  │ Sayfa şeridi (sekme/küçük resim, sürükle)     │ Mantık       │
│ (ağaç)   │ Canvas: renderer tasarım modunda,            │ Görünüm      │
│          │ 12 kolon grid, bırakma göstergeleri          │ Baskı        │
│          │                                              │ Gelişmiş     │
│          │                         AI paneli (açılır) → │              │
└──────────┴──────────────────────────────────────────────┴──────────────┘
```

- **Canvas:** `@wrongform/renderer` `mode: 'design'` ile çizer. Her node bir seçim çerçevesi, sürükleme tutamacı, genişlik tutamacı (span değiştirme), mantık rozeti (kuralı varsa), yorum rozeti, presence halkası taşır.
- Canvas seçimi ve tutamaçları çağıran uygulamadan alır. Renderer seçim, hayalet, gizli alan, yorum ve presence durumlarını çerçevede gösterir. Tutamaçlar çağıranın klavye ve işaretçi bağlarını kullanır.
- **Sürükle-bırak (`@oxog/dragkit`):** paletten canvas'a ekleme, sıralama, container içine/dışına, sayfa şeridine bırakarak sayfalar arası taşıma, outline ağacında taşıma, klavye ile taşıma (`Space` al, ok tuşları, `Space` bırak). Her bırakma tek bir transaction.
- **Sayfa içi sıralama:** Tuvalde kartlar, taşıma düğmesiyle işaretçi veya klavye kullanılarak sıralanır. Hedef kart vurgulanır. Bırakma tek `node.move` işlemi oluşturur. Escape iptal eder. Taşıma düğmesi düzenleme yetkisi ve en az iki kart veya sayfa olduğunda gösterilir. Bkz. [ADR 0163](../../adr/0163-sort-form-fields-in-canvas.md).
- **Bölüm hedefleri:** Bölümün sonu ayrı bir bırakma hedefidir. Bölüm içi kartlar tuvalde sıraya girer ve sayfa köküne veya diğer sayfaya taşınabilir. Kartın kimliği korunur ve ebeveyn değişiminde odak taşınan karta döner. Bkz. [ADR 0226](../../adr/0226-drag-fields-through-sections.md).
- **Anahat:** İç içe listeler formun sayfa ve bölüm yapısını gösterir. Masaüstünde alan, tutamacından başka satıra, bölüm sonuna veya sayfa sonuna taşınabilir. Klavyedeki hedef ve geri alma davranışı tuvali izler. Tek seçili alan `Alt+↑/↓` ile kendi ebeveyni içinde sıralanabilir. Bkz. [ADR 0227](../../adr/0227-move-fields-from-outline.md).
- **Alanları bölüme al:** Aynı ebeveyndeki seçim, tuval araç çubuğu veya `Ctrl/Cmd+G` ile yeni bölüme alınır. Bölüm ilk seçili alanın yerinde açılır ve alanların formdaki sırasını korur. İşlem tek adımda geri alınır. Bkz. [ADR 0228](../../adr/0228-group-selected-fields.md).
- **Paletten alan bırakma:** Masaüstü palet tutamacı alanı boş tuvale, mevcut kartın önüne veya bölümün sonuna bırakır. Her bırakma tek `node.insert` işlemi üretir. Palet düğmesi masaüstü ve mobilde seçili bölüme, seçili alanın doğrudan bölümüne veya sayfanın sonuna ekler. Bkz. [ADR 0167](../../adr/0167-add-fields-by-dropping-on-canvas.md), [ADR 0225](../../adr/0225-form-sections.md) ve [ADR 0226](../../adr/0226-drag-fields-through-sections.md).
- **Sayfa ayarları:** Tasarımda etkin sayfanın başlığı ve açıklaması Radix dialog üzerinden formun varsayılan dilinde düzenlenir. Değişen metinler tek işlemde kaydedilir. Boş metnin başka çevirileri varsa varsayılan dilde boş metin saklanır. Tek dilde boş metin şemadan kaldırılır. Başlık şeritte, başlık ve açıklama renderer'da görünür. Bkz. [ADR 0174](../../adr/0174-editor-page-settings.md).
- **Sayfa sıralama:** Düzenleyici sayfa sırasını şeritte işaretçi veya klavyeyle değiştirir. Bırakma tek `page.move` işlemidir. Etkin sayfanın kimliği ve içeriği korunur. Bkz. [ADR 0176](../../adr/0176-editor-page-order.md).
- **Sayfalar arası taşıma:** Kart başka bir sayfanın şerit öğesine bırakılır. Hedefin sonuna tek işlemle eklenir ve hedef sayfada seçilir. Bkz. [ADR 0184](../../adr/0184-move-field-between-pages.md).
- **Alan paleti:** Etkin alan türleri katalog kategorileriyle gruplanır. Görünen ad, kısa tip kimliği veya grup adı aranabilir. Tasarımda `/` aramayı odaklar ve gerekirse dar ekran paletini açar. Bkz. [ADR 0178](../../adr/0178-builder-field-palette-navigation.md).
- **Tuvalde genişlik:** On iki kolonlu ızgaradaki seçili kart, işaretçi veya klavyeyle genişletilir. Sürükleme tasarım yerleşimini anlık değiştirir. Bırakma tek taslak işlemi üretir ve Escape iptal eder. Bkz. [ADR 0183](../../adr/0183-resize-field-on-canvas.md) ve [ADR 0226](../../adr/0226-drag-fields-through-sections.md).
- **Kısayollar:** `Ctrl/Cmd+Z/Y`, `Ctrl/Cmd+C/V/D` (çoğalt), `Delete`, `Ctrl/Cmd+K` (AI komutu), `Ctrl/Cmd+G` (seçileni section'a sar), `Alt+↑/↓` (taşı), `/` (palet araması).
- **Düzenleyici panosu:** Tasarımda seçili alanlar tarayıcı pano olaylarıyla kopyalanır. Geçerli fragment etkin sayfanın sonuna tek işlemle eklenir ve yeni kökler seçilir. Metin girişleri ve dialoglar doğal pano davranışını kullanır. Bkz. [ADR 0173](../../adr/0173-editor-clipboard.md).
- **Alan eylemleri:** Tek seçili öğe, ayarlar menüsünden veya metin denetimlerinin dışında klavye kısayollarıyla çoğaltılır ve taslaktan kaldırılır. Kopya aynı ebeveyn içerisinde hemen sonraki sıraya eklenir ve seçilir. Her iki eylem de taslak geçmişinden geri alınır. Bkz. [ADR 0164](../../adr/0164-field-actions-in-inspector.md).
- **Inspector:** Genel (etiket, açıklama, yardım, placeholder — dil seçicili; key; tip değiştirme), Doğrulama (zorunlu, validator listesi, mesajlar), Mantık (görünür/aktif/zorunlu/salt okunur/hesaplanan/varsayılan için kural editörü), Görünüm (span, yeni satır, tipin props'u — eklentinin inspector'ı veya otomatik form), Baskı (gizle, sayfa kırılımı, birlikte tut, baskı etiketi), Gelişmiş (sensitive, analitik hariç, blok bağlantısı, node id). Genel sekmesinde yeni satır ayarı yerleşim denetimlerinin yanında, baskı ve gelişmiş ayarlar açılır bölümlerdedir. Baskı etiketi form dilleri ekranında çevrilir. Bkz. [ADR 0244](../../adr/0244-node-inspector-settings.md).
- **Alan seçenekleri:** Etkin tip ve sürümün katalog şeması temel denetimleri oluşturur. Alan seçenekleri bir bütün olarak vld ile doğrulanır ve tek taslak işlemiyle kaydolur. Bkz. [ADR 0171](../../adr/0171-scalar-field-options-in-inspector.md).
- **Doğrulama:** Cevap alanı için uyumlu yerel doğrulayıcı seç, parametre ve isteğe bağlı mesajı düzenle. Kurallar ekleme, düzenleme ve kaldırmadan sonra geri alınabilir. Eşzamanlı düzenleme mevcut listeyi korur. Bkz. [ADR 0234](../../adr/0234-edit-field-validators.md).
- **Veri anahtarı:** Cevap ve tekrar anahtarı Genel ayarlardan düzenlenir. Doğrudan WFX başvuruları aynı kayıtta güncellenir. Yayımlanmış form için yayın uyarısı gösterilir. Bkz. [ADR 0242](../../adr/0242-rename-form-data-key.md).
- **Alan tipi:** Cevap alanının tipi Genel ayarlardan değiştirilebilir. Geçerli ortak seçenekler, veri anahtarı ve etiket korunur. Bkz. [ADR 0243](../../adr/0243-change-field-type.md).
- **Doğrulama koşulu:** İsteğe bağlı koşulu alan ve karşılaştırma seçerek veya WFX ile ayarla. Boş koşul her zaman uygulanır. Bkz. [ADR 0235](../../adr/0235-conditional-field-validation.md).
- **Hesaplanan doğrulama sınırı:** İfade desteği bildiren tek sayısal parametre sabit değer veya WFX olabilir. Bkz. [ADR 0236](../../adr/0236-validation-parameters-from-answers.md).
- **Çeviri modu:** inspector ve canvas'ta iki dil yan yana; eksik çeviri listesi.
- **Form ayarları:** Doldurma ayarları, e-posta bildirimleri ve diller aynı Radix iletişim kutusunun sekmelerinde açılır. Sekme geçişi pencere açık kaldığı sürece form girişlerini korur. Kayıt veya kapatma odağı Form ayarları düğmesine döndürür. Doldurma ayarlarındaki form analitiği anahtarı taslağı günceller ve sonraki yayıma uygulanır (Faz 8 §2.1). Tuvalde sayfalar ve doğrudan düzenleme eylemleri görünür kalır. Bkz. [ADR 0620](../../adr/0620-builder-form-settings-dialog.md).
- **Form dilleri:** Tasarımda formun dillerini ve varsayılan dilini göster. Kullanıma açılan dil, önizlemede hemen seçilebilir. Eşzamanlı eklemeler ortak listede korunur. Bkz. [ADR 0203](../../adr/0203-add-form-languages.md).
- **Sayfa çevirileri:** Form dilleri dialogunda etkin sayfanın başlık, açıklama ve alan metinlerini hedef dile çevir. Kaynak ve hedef masaüstünde yan yana, telefonda alt alta görünür. Bkz. [ADR 0204](../../adr/0204-editor-page-translations.md).
- **Eklenti genişletmeleri:** `builderPanels` (sol/sağ panele sekme), `builderLints` (linter kuralları), `palette.add`. Etkin panel katkıları, düzenleme yetkisi olan üyeye masaüstü ve dar ekran araçlarında sekme olarak açılır. Panel etkin sayfayı ve seçimi taslaktan ayrılmış bir şema kopyasıyla okur (ADR 1429).
- **Giriş:** Form ayrıntısındaki düzenleyici bağlantısı `/admin/forms/:formId/builder` belgesini açar. Yetkili oturumun etkin eklentilerinden `builder` ve `runtime` modülleri aynı import map'e eklenir. Canvas, kayıtlı runtime denetimlerini kullanır. Standart Docker kurulumunda `core-fields` paketlenir. Bu sürüm kuruluysa yeni kuruluşun alan paleti oluşturma işlemi sırasında açılır. Bkz. [ADR 0156](../../adr/0156-builder-entry-and-plugin-modules.md) ve [ADR 0157](../../adr/0157-default-core-fields-on-provision.md).
- **Çalışma alanı:** Tasarım ve önizleme Radix sekmeleriyle aynı üst çubukta geçilir. Kart, tasarımda işaretçi ve klavyeyle seçilebilir. Dar ekranda palet ve ayarlar tuvalin üstüne dialog olarak açılır. Etiket, yer tutucu, koşulsuz zorunluluk, alan genişliği ve sayfa ekleme mevcut taslak işlemleriyle kaydedilir. Önizleme 390, 768 ve doğal genişlikte yalnız tarayıcı belleğinde doldurulur. Bkz. [ADR 0161](../../adr/0161-designed-form-workspace.md).
- **Form adı:** AI eylemleri açıkken orta ve geniş ekranlarda görünüm sekmeleri ayrı satıra geçerek form adına yer açar. Masaüstünde sekme grubu doğal genişliğinde kalır. Bkz. [ADR 0693](../../adr/0693-builder-toolbar-document-title.md).
- **Alan metni:** Etiket ile yer tutucu arasında geçerken değişiklikler aynı yerel düzenlemede kalır. Odak metin grubundan çıkınca geçerli değişiklikler birlikte kaydolur. Bkz. [ADR 0185](../../adr/0185-save-field-text-on-blur.md).
- **Açıklama ve yardım:** Alanın Genel ayarlarında isteğe bağlı metinler katlanabilir grupta düzenlenir. Etiket ve yer tutucuyla aynı taslak işleminde kaydolur. Önizleme açıklamaları alanla erişilebilir olarak ilişkilendirir. Bkz. [ADR 0194](../../adr/0194-field-guidance.md).
- **Masaüstü yan panelleri:** Palet ve ayarlar kaydırılan tuvalin yanında, üst çubuğun altında görünür kalır. İçerikleri bağımsız kayar. Ana hat öğesi seçildiğinde kart görünür alana gelir. Bkz. [ADR 0190](../../adr/0190-stick-editor-panels.md).

- Seçenek satırı ekleme ve kaldırma odağı aynı React commit’inde taşır. Sonraki klavye işlemi yeni seçilen denetime gider. Bkz. [ADR 0260](../../adr/0260-choice-option-focus.md).

### 2.7 Kural editörü

- İki mod, aynı AST: **görsel** ve **ifade**.
- Görsel mod şu alt kümeyi düzenler: `<ref> <op> <değer>` karşılaştırmaları (`== != < <= > >= in not in`), `isEmpty/isFilled(ref)`, bunların `and`/`or` grupları (iç içe 2 seviye), `not`. Değer girişi, referans alanın tipine göre (seçenekli alanda seçenek listesi, tarihte tarih seçici, sayıda sayı).
- AST görsel alt kümeye sığmıyorsa görsel mod kilitlenir ve "Bu kural ifade modunda düzenlenebilir" gösterilir.
- Mantık paneli görünürlüğün yanında alanın kullanılabilirliğini ve salt okunur olmasını da aynı koşul denetimleriyle düzenler. Görünürlük ve kullanılabilirlik sabitleri WFX `true` ve `false` olarak saklanır. Bkz. [ADR 0205](../../adr/0205-edit-field-access-rules.md).
- Her alan kuralında Görsel ve İfade sekmeleri vardır. Görsel alt kümenin dışındaki kural İfade sekmesinde açılır. Sözdizimi hatası satır ve karakterle, kaydetme öncesi tip veya döngü hatası alanın yanında gösterilir. Bkz. [ADR 0206](../../adr/0206-edit-field-rule-expressions.md).
- İfade girişi WFX için Codeshine token'larını formun renkleriyle gösterir. Klavye, seçim ve yardımcı teknoloji için yerel metin denetimini kullanır. Bkz. [ADR 0207](../../adr/0207-highlight-wfx-input.md).
- İfade içindeki menü alan anahtarlarını, etkin işlevleri ve form bağlamlarını ekler. `Ctrl+Space` imleçteki adı tamamlar. Bkz. [ADR 0208](../../adr/0208-complete-wfx-references.md).
- İfade menüsünde alan önerisi işaretçi veya klavyeyle vurgulandığında açık tuvaldeki kartın çevresinde kesikli çerçeve belirir. Menü kapanınca çerçeve kalkar. Bkz. [ADR 0214](../../adr/0214-highlight-wfx-field-references.md).
- Görsel mod aynı satır düzenleyicisiyle birden çok koşulu grup olarak birleştirir. Kullanıcı tüm koşulları veya herhangi bir koşulu seçer. Düz grup sırayı koruyan bir WFX zinciridir. Bkz. [ADR 0213](../../adr/0213-flat-visual-rule-groups.md).
- Ana grupta bir iç grup seviyesi düzenlenebilir. Koşulların ve grupların sonucu tersine çevrilebilir. Açık parantezler, aynı bağlacı kullanan iç grubun biçimini de korur. Bkz. [ADR 0215](../../adr/0215-nested-visual-rules.md).
- İfade modu: tek satırlık/çok satırlık editör, `@oxog/codeshine` ile sözdizimi renklendirme, otomatik tamamlama (data key'ler, `$` bağlamları, fonksiyonlar ve imzaları), satır içi hata (parser ve tip denetimi), referans verilen alanın üzerine gelince canvas'ta vurgulama.
- Dönüşüm: görsel → AST → `printer` → kaynak; kaynak → parser → AST → görsel (round-trip testli).
- Görünürlük için ilk görsel akış Mantık sekmesinden tek alan karşılaştırması sunar. Boşluk denetimi ilgili standart işlev etkinse seçilebilir. Motor döngü ve tip hatasını kayıt öncesi denetler. Bkz. [ADR 0179](../../adr/0179-visual-field-visibility.md).
- Zorunluluk aynı görsel alt kümeyi kullanır. Mantık sekmesinde görünürlük ve zorunluluk ayrı Radix accordion bölümleridir. Koşul etkin olduğunda genel ayarlardaki anahtar düzenleme yerini belirtir. Bkz. [ADR 0182](../../adr/0182-visual-field-required.md).
- Statik tek seçimli referanslar karşılaştırma değerini seçenek etiketiyle gösterir ve kuralda aynı seçeneğin kararlı değerini kullanır. Silinmiş seçenek karşılaştırması yeni bir seçim yapılana kadar saklanır. Bkz. [ADR 0189](../../adr/0189-choice-values-in-visual-rules.md).
- Statik çoklu seçimli referanslar, bir kalıcı seçeneğin seçili olup olmadığını `in` ve `not in` ile denetler. Boş seçim hiçbir seçeneği içermez. Bkz. [ADR 0192](../../adr/0192-multiple-choice-rules.md).
- Sayfa ayarlarının Akış sekmesi sayfa görünürlüğünü ve sıralı dalları ortak WFX denetimiyle düzenler. Dal hedefi seçili sayfa veya gönderimdir. Eşleşme yoksa bir sonraki görünür sayfa açılır. Eşzamanlı akış düzenlemesi varsa mevcut kayıt korunur. Bkz. [ADR 0221](../../adr/0221-page-routing-controls.md).
- Sayfa koşulları ortak görsel kural dialogundan kurulabilir. Koşul önce yerel akışa eklenir ve akış uygulanınca kaydolur. Bkz. [ADR 0222](../../adr/0222-visual-page-conditions.md).

### 2.8 Mantık görünümü

- Düğümler: sayfalar, kuralı olan veya kurala konu olan node’lar, kullanılan form değişkenleri ve hedef olduğunda gönderim. Kenarlar motor analizindeki yazılmış koşulların bağımlılıklarını ve sıralı `next` dallarını gösterir. Bkz. [ADR 0256](../../adr/0256-builder-logic-graph.md).
- Yerleşim: kendi katmanlı DAG algoritmamız (`builder-react/src/logic-graph/layout.ts`: katman atama → çaprazlama azaltma (barycenter, 4 tur) → koordinat), SVG çizim, yakınlaştırma/kaydırma.
- Bir düğümü etkinleştirmek Tasarım sekmesinde ilgili sayfayı veya alanı açar ve odağı ona taşır. İlgili ifadeler bağlantı listesinde görünür. Döngü kırmızı kenarla ve metinle gösterilir. Radix araç çubuğu yakınlaştırma ve sığdırmayı yönetir. Grafik alanı işaretçiyle veya doğal kaydırmayla gezinilebilir.

### 2.9 Önizleme ve what-if

- Önizleme sekmesi: renderer `mode: 'fill'`, engine tarayıcıda, cihaz genişlikleri (360, 768, 1280), dil seçici, wizard gezinmesi; veri sunucuya gönderilmez.
- Form akışı kipi ilk görünür sayfada başlar, ileri ve geri için motorun gezinmesini kullanır ve bitişte gönderimi yerel olarak doğrular. Sayfa incelemesi etkin sayfaya doğrudan erişim sağlar. Cihaz genişliği test değerlerini korur. Bkz. [ADR 0175](../../adr/0175-editor-preview-form-flow.md).
- Birden çok dil yapılandırılmışsa önizlemede form dili seçilir. Seçim, etkin dili motor bağlamına ve alan denetimlerine iletir. Dil değişikliği yeni bir yerel deneme başlatır. Bkz. [ADR 0202](../../adr/0202-preview-form-languages.md).
- What-if paneli: test değerleri seti oluşturma/kaydetme (form başına, `localStorage`), "Neden görünür/gizli?" açıklaması: seçili node'un hücresi için değerlendirme izi (`engine.explain(cellAddress)` → ifade, referansların o anki değerleri, alt ifadelerin sonuçları ağacı).
- Test verileri dialogu mevcut cevapları bu tarayıcıda bir adla kaydeder ve yeni bir denemeye yükler. Kayıt anahtarı kuruluş, kullanıcı ve formu kapsar. Bkz. [ADR 0239](../../adr/0239-remember-preview-scenarios.md).
- Neden? dialogunda gizli alanlar seçilebilir. Güncel görünürlük, ilgili cevaplar ve değerlendirme adımları gösterilir. Bkz. [ADR 0241](../../adr/0241-preview-visibility-panel.md).
- `explain` engine'e bu fazda eklenir (P2-T12).

### 2.10 Yayın ve versiyonlar

- Yayın öncesi taslak denetimi, kayıtlı revizyonu tenant'ın etkin katkılarıyla `analyzeForm` ve alan tiplerinin `check` fonksiyonlarına verir. Validator kimlikleri denetlenir. Tamamı sabit olan parametreler validator şemasıyla doğrulanır. Sonuçta hata varsa `valid: false` döner. `form.beforePublish` ve önceki yayınla karşılaştırma yayın işlemine aittir.
- Düzenleyicide taslak denetimi, ortak HTTP taşıması üzerinden kayıtlı revizyonu okur. Sonuç, bekleyen yerel işlem yoksa ve revizyon son kayıtla eşleşiyorsa gösterilir. Alanla ilişkili sonuç ilgili sayfaya gidip alanı seçer. Bkz. [ADR 0165](../../adr/0165-check-saved-draft-in-editor.md).
- Builder kataloğu alan ve validator şemalarını JSON Schema olarak, fonksiyonların çağrı adlarını ve imzalarını, eklenti blokları ile tenant bloklarının güncel sürümlerini veri olarak döndürür.
- Yayın akışı (`forms.publish`): form satırı kilitlenir → tenant registry'siyle `analyzeForm` + tip `check`'leri + `form.beforePublish` hook'u → hata varsa `422` ve sorun listesi → `form_versions` satırı (`version = max + 1`, `schema`, `schema_hash = sha256(canonicalJson(schema))`, `plugin_lock`) → `forms.current_version_id`, `status = 'published'` → `form.published` event'i.
- Yayın yetkili kullanıcı düzenleyiciden kayıtlı revizyonu notla birlikte yayımlayabilir. Yanıt kesilirse aynı yayın isteği aynı anahtarla tekrarlanır. Hatalar alan konumuyla, başarı yeni sürüm numarasıyla gösterilir. Açık yayın dialogunda odak yeni sürüm bildirimine geçer. Paylaşım yetkisi varsa Tab paylaşım bağlantısına ilerler. Bkz. [ADR 0169](../../adr/0169-publish-from-form-editor.md).
- Yayın penceresindeki saklama özeti incelenen kayıtlı revizyona bağlıdır. Revizyon değişince kullanıcı güncel kayıtlı taslağın incelemesine açıkça geçebilir. Kesilen isteğin tekrarı özgün özeti, notu ve anahtarı korur. [ADR 1648](../../adr/1648-bind-publication-review-to-saved-revision.md)
- Yayın isteği beklerken pencere kapatılırsa yeniden açıldığında o denemenin sonucu gösterilir. Başarı bildirimi odağı alır ve izin varsa paylaşım bağlantısı görünür. Sonuç kapatıldıktan sonra bir sonraki açılış yeni bir yayın denemesi sunar. [ADR 1627](../../adr/1627-keep-publication-results-until-reviewed.md)
- Form ayrıntıları yayımlanmış sürümleri tarih ve notla, en yeniden başlayarak listeler. Güncel sürüm işaretlenir. Sürüm ayrıntısı kayıtlı şema özetini ve eklenti kilidini okur. Bkz. [ADR 0170](../../adr/0170-visible-form-version-history.md).
- `plugin_lock`: açıkça belirtilen eklentiler ile alan, doğrulayıcı ve ifade katkılarının etkin sürümlerini, kurulum bağımlılıklarıyla beraber içerir. Açık sürüm aralıkları kurulu sürümle karşılaştırılır. Bkz. [ADR 0168](../../adr/0168-atomic-form-publication.md).
- Diff (`builder-core/src/diff.ts`): node id'sine göre eklenen/silinen/değişen (değişen yollar listesiyle)/taşınan; sayfalar ve ayarlar için de. UI: versiyon seçici, değişiklik listesi, iki önizlemeyi yan yana gösterme.
- Yayımlanmış iki sürümün kayıtlı şeması alan, sayfa ve ayar listelerinde karşılaştırılır. Kardeşler arasına eklenen veya kaldırılan alan, diğer kardeşlerin sırasını kendiliğinden taşıma olarak işaretlemez. Bkz. [ADR 0201](../../adr/0201-compare-published-forms.md).
- Yönetim istemcisi çalışma zamanı eklentisinin erişilebilirliğini içe aktarmadan önce HEAD ile kontrol eder. Yayın karşılaştırması geçici erişim hatasından sonra aynı dialogda tekrar açılabilir. Bkz. [ADR 1593](../../adr/1593-retry-admin-runtime-modules.md).
- Geri yükleme seçilen sürüm ile taslağın farkını `form.restore` olarak atomik uygular. Bir op değişen node’ları, sayfaları ve kök ayarlarını taşıyabilir. Beklenen revizyon ve ters fark saklanır. Bkz. [ADR 0261](../../adr/0261-atomic-version-restore.md).
- Sürüm geçmişi seçilen sürüm ve taslak revizyonuyla geri yüklemeyi onaylatır. Çakışınca yeni revizyon okunabilir. Başarılı işlem yeniden düzenlemeye götürür. Bkz. [ADR 0262](../../adr/0262-restore-from-version-history.md).

### 2.11 AI gateway iskeleti

Çekirdek servis `ai-gateway` (`apps/server/src/services/ai/*`):

```ts
interface AiGateway {
  chat(req: {
    feature: AiFeature                           // 'builder.generate' | 'builder.edit' | 'builder.chat' | ...
    messages: AiMessage[]
    tools?: AiToolSpec[]                         // { name, description, inputSchema: JSONSchema }
    toolChoice?: 'auto' | { name: string }
    responseFormat?: { type: 'json_schema'; schema: JSONSchema }
    maxOutputTokens?: number
    stream: boolean
  }): AsyncIterable<AiChunk>                     // text delta | tool call delta | usage | done
}
```

- Sağlayıcı seçimi tenant ayarlarından (`tenants.settings.ai = { provider, model, fallbackModel? }`), sağlayıcı eklentileri `aiProviders` registry'sinde.
- Bu fazda iki sağlayıcı eklentisi: `ai-openai` (OpenAI uyumlu her uç; `baseUrl` ayarlanabilir: OpenAI, OpenRouter, DeepSeek, GLM, vLLM, Ollama'nın OpenAI uyumlu ucu) ve `ai-anthropic`.
- OpenAI uyumlu katkı `ai-openai/chat`, tenant config'inde API taban adresini ve uyumluluk seçeneklerini kullanır. Sağlayıcı yalnız bildirilip onaylanan ağ host'larına bağlanır. Diğer genel OpenAI uyumlu servisler için kurulum kendi paketinde host'u bildirir ve onaylar. Model uçları yetenek bilgisi döndürmezse arayüz verilmeyen alanları bilinmiyor olarak gösterir. Bkz. [ADR 0278](../../adr/0278-openai-compatible-provider.md).
- Anthropic katkısı `ai-anthropic/chat`, Claude model listesi ile Messages API'sini kullanır. Sağlayıcının açıklanan model yetenekleri korunur. Akışta başlama, araç parçaları, toplam kullanım ve bitiş ortak gateway olaylarına çevrilir. Bkz. [ADR 0282](../../adr/0282-anthropic-provider.md).
- Her çağrı: kota kontrolü (`usage_counters`, metrik `ai_tokens`), `ai.beforeRequest` hook'u (Faz 5'te PII maskeleme eklentisi), çağrı, `ai_usage` kaydı (maliyet: model fiyat tablosu `ai-gateway/pricing.json`, platform admin tarafından güncellenebilir).
- Sunucu yalnız etkin tenant ve kayıtlı sağlayıcı katkısı için konfigürasyonu çözer. Sağlayıcının `api-key` sırrı kendi tenant kapsamından alınır. `ai.beforeRequest` mesaj, araç ve üretim seçeneklerini değiştirir. Çağrı kimliği, özellik, akış modu ve iptal sinyali çağırana bağlı kalır. İstek çıkış sınırı belirtilmezse 1.024 token uygulanır. Bkz. [ADR 0276](../../adr/0276-tenant-ai-resolution.md).
- Hazırlanan isteğe ait birincil model, ilk metin veya araç parçası çıkmadan sağlayıcı hatası verirse aynı katkının farklı yedek modeli bir kez denenebilir. Her deneme kendi modeline kota ve kullanım yazar. Bkz. [ADR 0280](../../adr/0280-ai-fallback-before-output.md).
- Gateway etkin tenant katkısını ve sağlayıcı konfigürasyonunu doğrular. İstek hazırlığı sonrası kota rezervasyonu yapar. Metin ve tool call parçaları akarken biriken usage son tamamlamadan önce muhasebeleştirilir. Erken bitiş, iptal ve sağlayıcı hatası rezervasyona bildirilir. Bkz. [ADR 0271](../../adr/0271-ai-gateway-stream.md).

```ts
interface AiProviderDef {
  name: string
  configSchema: VldSchema<unknown>               // apiKey sır olarak, baseUrl, varsayılan model
  listModels(config, signal?): Promise<Array<{ id: string; contextTokens?: number; vision?: boolean; tools?: boolean; jsonSchema?: boolean; local: boolean }>>
  chat(config, req): AsyncIterable<AiChunk>
}
```

### 2.12 Builder AI

**Bağlam oluşturma** (`builder-core/src/ai/context.ts`):

- `describeForm(schema, locale)`: AI için kompakt metin taslağı. Örnek:
  ```
  form "İzin talebi" locales=[tr,en] mode=wizard
  page pg_01 "Kişisel bilgiler"
    nd_01 core-fields/radio key=marital_status label="Medeni durum" required options=[single,married]
    nd_02 core-fields/text key=spouse_name label="Eşinizin adı" visible:"marital_status == 'married'"
  ```
- Tip kataloğu: tenant'ta etkin her alan tipinin `fullName`, `ai.description`, `ai.propsHint` ve `describeSchema(propsSchema)` çıktısı; fonksiyon listesi ve imzaları; validator listesi.
- Seçim bağlamı (Cmd+K): sadece seçili alt ağaç + ebeveyn zinciri + referans verilen alanlar tam ayrıntıyla, gerisi sadece başlık satırlarıyla. Bağımlılıklar kural motorunun çözdüğü WFX kapsamından gelir. Bağımlı alanın ebeveynleri, kullanılan form değişkenleri ve dolaylı bağımlılıklar da ayrıntılıdır. Form şeması ve etkin tip kataloğu dışında yanıtlar, bağlantı anahtarları, örnek cevaplar ve kuruluş ayarları istem bağlamına alınmaz.

**Araç (tool):** `propose_changes` — `{ summary: string, ops: Op[] }`. JSON Schema, normal düzenleme işlemlerinin VLD şekillerinden üretilir. Yeni düğüm ve sayfalar için tek işlem grubunda benzersiz `"$new:<etiket>"` kullanılır. Etiket küçük harfle başlar ve en çok 40 küçük harf, rakam ya da alt çizgi içerir. Sunucu aynı gruptaki yapısal başvuruları doğru türdeki gerçek kimliğe çözer. Metin, veri anahtarı ve WFX kaynakları aynen kalır. Bilinmeyen, yinelenen veya yanlış türde başvuru öneriyi reddeder. Yayın geçmişi için ayrılan `form.restore` bu araçta yoktur. Bkz. [ADR 0288](../../adr/0288-ai-proposal-identifiers.md).

**Doğrulama döngüsü** (`ai-gateway/builder-loop.ts`, en fazla 3 deneme):
1. Tool çıktısını vld ile ayrıştır → başarısızsa `toRetryMessage(result, { input })` ile modele geri ver.
2. Op'ları draft'ın bir kopyasına `apply` et → `OpError` varsa okunur mesajla geri ver.
3. `analyzeForm` → `expr.*` hataları varsa geri ver.
4. Başarılı: önerilen transaction (uygulanmamış) + özet istemciye döner.

**Arayüz:**
- **Sıfırdan üret:** "Yeni form → AI ile" diyaloğu; açıklama + dil + mod; sonuç önizlemesi; "Oluştur" ile form yaratılır ve transaction `source: 'ai'` ile uygulanır. Tek sayfa ve adım adım düzenleri, klavyeyle kullanılabilen görünür bir seçim grubu olarak sunulur. [ADR 1529](../../adr/1529-show-ai-form-layout-choices-inline.md)
- **Cmd/Ctrl+K veya araç çubuğundaki AI düğmesi:** seçili alanlar üzerinde komut; sonuç **hayalet** olarak gösterilir (renderer tasarım modunda `ghost: 'added' | 'removed' | 'changed'` süslemeleri); her işlem için ayrı onay kutusu. Önce ve Sonra sekmeleri seçimin etkisini karşılaştırır. Seçim, hedefleri ve kuralları doğrulandıktan sonra bütün olarak uygulanır.
- **Sohbet paneli:** kayıtlı formun tamamıyla akışlı sohbet. Editörde tamamlanan son altı soru ve yanıt çifti sonraki isteğe bağlam olur. Öneri gelirse okuyucu karşılaştırabilir, düzenleyici seçili işlemleri makbuzla kaydedebilir. Kapanış devam eden akışı iptal eder. Bkz. [ADR 0296](../../adr/0296-ai-chat-transcript.md).
- Önerilen transaction bekletilirken başka biri formu değiştirirse, öneri kabul edildiğinde normal rebase uygulanır. Reddedilen işlemler kullanıcıya listelenir. Düzenleme komutu kayıtlı taslağa ve açıldığı andaki seçime bakar. Kullanıcı akışı durdurabilir. Onaydan sonra makbuz taslağa işlendiğinde sonuç görünür. Bkz. [ADR 0295](../../adr/0295-ai-command-review.md).

Düzenleme yetkisi olan kullanıcı doldurma ayarlarında otomatik kayıt, e-posta devamı ve iletişim alanı doğrulamasını taslağa kaydeder. Bu ayarlar yeni yayınla geçerli olur. Bkz. [ADR 0325](../../adr/0325-builder-respondent-settings.md).

## 3. Görevler

### P2-T01 — Op modeli, apply, inverse
- [x] Durum
- Bağımlılık: Faz 1
- Referans: bu dosya §2.1, `04-form-schema.md`
- Dosyalar: `packages/builder-core/{package.json,tsconfig.json,src/index.ts,src/ops/*}`, `pnpm-lock.yaml`, `vitest.config.ts`
- İş: op tipleri + vld şemaları (yol kısıtlarıyla), `apply` (yapısal paylaşım), `inverse` üretimi, op doğrulama (tip `propsSchema` alt yolu dahil; registry dışarıdan verilir).
- Kabul kriterleri: Property test: rastgele geçerli op dizisi uygulanıp ters op'lar ters sırada uygulandığında başlangıç şeması elde edilir (5.000 örnek). Geçersiz op'larda exception yok, `OpError`.
- Doğrulama: Node ve Chromium’un her biri 5.000 düzenleme dizisinin ters uygulamasında özgün şemayı elde etti. Uygulama ve ters işlemlerde alt ağaç, dizin, değişmeyen şema dalları, geçersiz yol ve kayıtlı props şeması sınandı. İşlem paketinin satır kapsamı %99,09. Altı npm sürümüne geçici yayın yaşı istisnasıyla `pnpm verify --maxWorkers=2` 1.293 testle geçti. Üretim derlemesi, SDK API raporu ve motor boyutu denetimi başarılı.

### P2-T02 — Transform ve yakınsama
- [x] Durum
- Bağımlılık: P2-T01
- Referans: §2.2
- Dosyalar: `packages/builder-core/src/{index.ts,ops/{apply,schemas,transform,positions,transform.test,convergence.test}.ts,ops/fixtures/*}`
- İş: `transform(base, op, against)`, `transformTx(base, tx, concurrent)`, `rebase(base, baseRev, pending, remote)`.
- Kabul kriterleri: Simülasyon: 3 istemci, rastgele op'lar, rastgele ağ gecikmesi ve sıra, sahte sunucu; 2.000 senaryoda tüm istemciler sunucuya yakınsar. Tablo §2.2'deki her satır için birim test.
- Doğrulama: Node ve Chromium’un her biri üç istemcili 2.000 senaryoyu tamamladı. Altı npm sürümüne geçici yayın yaşı istisnasıyla `pnpm verify --maxWorkers=2` 1.317 testle geçti. İşlem paketinin satır kapsamı %99,48. Üretim derlemesi, SDK API raporu ve motor boyutu denetimi başarılı.

### P2-T03a — Form kayıtları ve çalışma alanı erişimi
- [x] Durum
- Bağımlılık: P2-T02
- Referans: `07 §4.4, §6`, `03 §5`, `06 §6.4`, ADR 0136
- Dosyalar: `apps/server/src/services/forms/*`, `apps/server/src/api/schemas/forms.ts`, sunucu rota bağlantısı, çekirdek yetki ve event kataloğu, `packages/kernel/migrations/0019_forms.sql`, `packages/postgres/src/schema/*`, `packages/postgres/src/forms.integration.test.ts`, `tooling/db-tests/*`
- İş: Form meta verisi, oluşturma kaynakları, form CRUD, slug, form ve builder tabloları, tenant ve workspace yetkileri.
- Kabul kriterleri: Gerçek PostgreSQL ve HTTP ile aynı başlığın eşzamanlı oluşturulması, yetkisiz aynı tenant çalışma alanına 403, başka tenant kaydına 404, geçerli ve geçersiz içe aktarma, arşiv ve eski ETag denetlenir.
- Doğrulama: `pnpm verify --maxWorkers=2` 1.317 testle, `pnpm test:db --maxWorkers=2` 54 testle geçti. 32 çekirdek tablonun PostgreSQL ve Drizzle tanımları ile zorunlu tenant politikaları doğrulandı. Üretim derlemesi ve SDK API denetimi başarılı. Yerel denetim yedi npm sürümüne geçici yayın yaşı istisnasıyla çalıştı.

### P2-T03b — Taslak düzenleme geçmişi ve API
- [x] Durum
- Bağımlılık: P2-T03a
- Referans: §2.3, `07 §4.4`, `03 §5`
- Dosyalar: `apps/server/src/services/drafts/*`, taslak API şemaları ve sunucu rota bağlantısı, kernel hook ve eklenti çözümleme arayüzü, `packages/testing/src/test-kernel.ts`, `packages/kernel/migrations/0020_form_transactions.sql`, Drizzle modeli, mimari denetim ve PostgreSQL entegrasyon testleri
- İş: `submitTransaction`, `GET /ops?sinceRev`, `GET /draft`, `POST /ops`, hook, revizyonlu işlem kaydı.
- Kabul kriterleri: Eş zamanlı 20 transaction gönderiminde revizyonlar boşluksuz ve sıralıdır. Aynı transaction yeniden gönderildiğinde tekrar uygulanmaz.
- Doğrulama: Gerçek HTTP ve PostgreSQL üzerinde 20 eşzamanlı işlem, aynı anda yeniden gönderim, eski tabandan dönüşüm, hook vetosu, geri alma ve commit bildirimi geçti. `pnpm verify --maxWorkers=2` 1.317 testle ve `pnpm test:db --maxWorkers=2` 55 testle tamamlandı. Üretim paketinden üç taslak rotası yüklendi. Yerel denetim yedi npm sürümüne geçici yayın yaşı istisnasıyla çalıştı.

### P2-T03c — Builder kayıtları ve yayın öncesi denetim
- [x] Durum
- Bağımlılık: P2-T03b
- Referans: §2.10, `04 §13`, `05 §6`, `07 §4.4`, ADR 0138
- Dosyalar: `apps/server/src/services/{builder-catalog,drafts}/*`, HTTP şemaları ve rota bağlantısı, engine alan çözümü, kernel fonksiyon kaydı, `packages/kernel/migrations/0021_builder_catalog.sql`, mimari denetim ve PostgreSQL entegrasyon testleri
- İş: `/check` ve `GET /api/v1/registry`.
- Kabul kriterleri: Etkin eklenti katkıları tenant kapsamında listelenir. Okunabilir taslakta ifade, tip sürümü, validator parametresi ve eklenti kontrolleri yol bazında sonuç verir. Denetim revizyonu değiştirmez.
- Doğrulama: `pnpm verify --maxWorkers=2` 1.322 testle, `pnpm test:db --maxWorkers=2` 56 testle geçti. Etkin katkılar, tenant blok sürümleri, çalışma alanı erişimi ve değişmeden kalan taslak revizyonu gerçek PostgreSQL üzerinde doğrulandı. Üretim paketi iki rotayı da yükledi. Yerel denetim yedi npm sürümüne geçici yayın yaşı istisnasıyla çalıştı.

### P2-T03d — Düzenleme geçmişinin saklanması
- [x] Durum
- Bağımlılık: P2-T03b
- Referans: §2.3, [ADR 0139](../../adr/0139-draft-history-retention.md)
- Dosyalar: `apps/server/src/services/drafts/`, iş ve yapılandırma bağlantısı, `packages/kernel/migrations/0022_draft_history_retention.sql`, Drizzle modeli ve PostgreSQL kabul testi
- İş: Onaylı saklama politikası, varsayılanı kapalı günlük iş, form kilidi ve tam işlem grubu sınırı.
- Kabul kriterleri: Yalnız yaş, yayın ve 1.000 revizyon koşullarını sağlayan tam önek silinir. Yeniden çalıştırma ve eşzamanlı düzenleme güvenlidir. Yayın, makbuz ve güncel taslak aynı kalır. Eski aralık 409, ilk makbuz tekrar okunabilir.
- Doğrulama: `pnpm verify`, üretim derlemesi ve 56 PostgreSQL testi geçti. Gerçek iş çizelgesi, kilitli formun atlanması, tam işlem grubu, yayın ve revizyon sınırları, tekrar ve geri kapatma doğrulandı. Demo ayarı kapalı ve iş çizelgesi boş.

### P2-T03 — Forms API ve draft servisi
- [x] Durum
- Bağımlılık: P2-T03a, P2-T03b, P2-T03c, P2-T03d
- Referans: §2.3, `07 §4.4`, `03 §5`
- Dosyalar: `apps/server/src/services/forms/*`, `services/drafts/*`, migration'lar (themes, forms, form_ops, form_versions, blocks, block_versions, templates, comments)
- İş: form CRUD, slug üretimi, workspace yetkileri, `submitTransaction`, `GET /ops?sinceRev`, `GET /draft`, `/check`, op log kırpma işi, `GET /api/v1/registry`.
- Kabul kriterleri: Eş zamanlı 20 transaction gönderiminde rev'ler boşluksuz ve sıralı; yetkisiz workspace'e erişim 403.

### P2-T04 — Realtime gateway
- [x] Durum
- Bağımlılık: P2-T04a, P2-T04b
- Referans: §2.4, `01 §10`

### P2-T04a — Ortak realtime protokolü
- [x] Durum
- Bağımlılık: P2-T03b
- Referans: §2.4, `01 §10`, `07 §4.4`, ADR 0144
- Dosyalar: `packages/builder-core/src/client/{draft-protocol,realtime-protocol}.ts`, `packages/builder-core/src/index.ts`, `apps/server/src/api/schemas/forms.ts`
- İş: İstemci ve sunucu için ortak mesaj şemaları, kesintisiz revizyon ve makbuz kontrolü, UTF-8 boyut sınırı.
- Kabul kriterleri: Node ve Chromium aynı mesajları doğrular. Taslak makbuzları dönüştürülmeden taşınır. Geçersiz mesajlar, revizyon boşluğu ve 1 MiB üzeri çerçeveler reddedilir.

### P2-T04b — Canlı bağlantı ve çok süreçli teslim
- [x] Durum
- Bağımlılık: P2-T04ba
- Referans: §2.4, `01 §10`, ADR 0144, ADR 0154
- Dosyalar: `apps/server/src/realtime/*`, ortak realtime protokolü, sunucu ve CLI bileşimi, Postgres dinleyicisi ve entegrasyon testleri
- İş: WebSocket sunucusu, kimlik ve yetki, kanal yönetimi, LISTEN/NOTIFY köprüsü, süreçler arası presence ve yavaş istemcide `resync`.
- Kabul kriterleri: İki ayrı `api` süreciyle bağlı istemciler birbirinin op'larını ve presence değişikliklerini alır. Ayrılan istemci listeden çıkar. Sağlıksız süreçten kalan üyelik 10 sn içinde sona erer. Bağlantı koptuğunda `sinceRev` ile eksikler gelir. Sunucu mesaj ve presence hız sınırlarını uygular.
- Doğrulama: İki ayrı CLI `api` sürecinde PostgreSQL üzerinden işlem, presence ve ayrılış teslimi sınandı. Lease süresi, tenant sınırı, hız limiti ve yeniden katılım hedef testlerde doğrulandı. `pnpm verify --maxWorkers=2` 1.403 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T04ba — WebSocket üzerinden kalıcı taslak işlemleri
- [x] Durum
- Bağımlılık: P2-T03, P2-T04a
- Referans: §2.4, `01 §10`, `07 §4.4`, ADR 0153
- Dosyalar: `apps/server/src/realtime/*`, HTTP dinleyicisi, sunucu ve CLI bileşimi, Postgres dinleyicisi ve entegrasyon testleri
- İş: Oturuma bağlı WebSocket üzerinden katılım, eksik revizyonlar, işlem makbuzları ve PostgreSQL bildirimleriyle süreçler arası op teslimi.
- Kabul kriterleri: İki API dinleyicisinde işlem ve makbuz teslim edilir. Yeniden bağlanan istemci eksik revizyonu alır. İzin geri alındığında veri aktarımı kesilir. 1 MiB mesaj sınırı uygulanır.
- Doğrulama: İki bağımsız API dinleyicisinin PostgreSQL üzerinden teslimi, yeniden katılım, origin ve oturum kontrolü, izin değişimi ve 1 MiB sınırı entegrasyon testinden geçti. `pnpm verify --maxWorkers=2` 1.402 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T04bb — Realtime bağlantısında kurulum adresi
- [x] Durum
- Bağımlılık: P2-T04ba
- Referans: §2.4, `01 §3`, `07 §1`, ADR 0982
- Dosyalar: `apps/server/src/configured-server.ts`, `apps/server/src/realtime/gateway.ts`, `packages/postgres/src/draft-realtime.integration.test.ts`, `deploy/smoke-browser.mjs`
- İş: Yeni realtime bağlantısını kurulumda kaydedilen dış erişim adresine göre doğrula.
- Kabul kriterleri: Kurulum kaydı öncesi dağıtım adresiyle bağlantı açılır. Kayıt sonrası yeniden başlatmadan kayıtlı adreste canlı bildirim alınır. Eski dağıtım adresi ve yabancı origin reddedilir.
- Doğrulama: Dört PostgreSQL realtime entegrasyon testi ve üretim Docker imajındaki Chromium kurulum akışı geçti. Tarayıcı canlı aboneliği ve sayfayı yenilemeden bildirim sayacını doğruladı. `pnpm verify` 2.858 testle geçti.

### P2-T05a — İyimser düzenleme, senkronizasyon ve seçim
- [x] Durum
- Bağımlılık: P2-T02
- Referans: §2.2, §2.5, `07 §4.4`, ADR 0140
- Dosyalar: `packages/builder-core/{tsconfig.json,src/index.ts,src/client/{store,transport,selection,store.test}.ts}`
- İş: Atomik yerel uygulama, gönderim kuyruğu, transport bağlantı ömrü, makbuz ve uzak geçmişle rebase, seçim.
- Kabul kriterleri: 50 çevrimdışı düzenleme bağlantıda sırasıyla kaydolur. Yanıtı kaybolan gönderim aynı gövdeyle tekrarlanır. Uzak onay ve retler bağımsız düzenlemeleri korur.
- Doğrulama: Node ve Chromium'da çevrimdışı kuyruk, kayıp yanıt, araya giren uzak işlem, ret, seçim ve bağlantı değişimi sınandı. `pnpm verify --maxWorkers=2` 1.336 testle geçti. İstemci kodunun satır kapsamı %96,42. Üretim derlemesi ve iki PostgreSQL regresyon testi geçti. Yerel denetim yedi npm sürümüne geçici yayın yaşı istisnasıyla çalıştı.

### P2-T05b — HTTP taşıma ve yeniden eşitleme
- [x] Durum
- Bağımlılık: P2-T05a, P2-T03b
- Referans: §2.5, `07 §2, §4.4`, ADR 0141
- Dosyalar: `packages/builder-core/src/client/*`, ortak taslak protokolü, `packages/sdk-js/src/index.ts`, sunucu taslak şeması dışa aktarımları, mimari denetim ve PostgreSQL entegrasyon testi
- İş: Beş saniyelik HTTP polling, yeniden bağlanma ve güncel draft ile resync.
- Kabul kriterleri: Gerçek HTTP üzerinden editör kuyruğu kaydolur. Kesintiden sonra aynı gönderim tekrar denenir. Eski geçmiş güncel taslağı yükler ve bekleyen düzenlemeleri ayrı korur.
- Doğrulama: Node ve Chromium'da beş saniyelik polling, tekrarlı teslim, makbuz ve kurtarma senaryoları geçti. Gerçek HTTP ve PostgreSQL'de istemci 1.024 numaralı taslağı yükledi, yerel işlemi korudu ve yeni işlemi 1.025 numaralı revizyona kaydetti. `pnpm verify --maxWorkers=2` 1.350 testle, `pnpm test:db --maxWorkers=2` 56 testle geçti. Üretim paketinden sunucu ve HTTP taşıması yüklendi. Yerel denetim yedi npm sürümüne geçici yayın yaşı istisnasıyla çalıştı.

### P2-T05c — Undo, redo ve pano
- [x] Durum
- Bağımlılık: P2-T05ca, P2-T05cb
- Referans: §2.5

### P2-T05ca — Form panosu
- [x] Durum
- Bağımlılık: P2-T05a
- Referans: §2.5, `04 §11`, `05 §2`, ADR 0142
- Dosyalar: `packages/builder-core/src/client/{store,clipboard,clipboard-expressions}.ts`, `packages/schema/src/{fragment,checks/forest}.ts`
- İş: Seçimi fragment olarak kopyala, pano biçimlerini destekle ve hedef kapsama atomik yapıştır.
- Kabul kriterleri: Yapıştırma yeni node kimlikleri üretir. Hedef anahtar çakışmaları çözülür. Kopyalanan alanlara bağlanan ifadeler doğru kapsamda kalır.

### P2-T05cb — Undo ve redo
- [x] Durum
- Bağımlılık: P2-T05a, P2-T05b
- Referans: §2.2, §2.3, §2.5, `07 §4.4`, ADR 0007, ADR 0143
- Dosyalar: `packages/builder-core/src/client/{store,history,history-effects,draft-protocol}.ts`, `packages/builder-core/src/ops/{schemas,transform,positions}.ts`, `apps/server/src/services/drafts/draft-service.ts`
- İş: Statekeeper komut geçmişi ve uzak değişikliklerden sonra undo/redo.
- Kabul kriterleri: Undo sonrası uzak değişiklik korunur. Undo gönderilirken araya giren uzak yazı korunur. Kısmi geri alma bildirilir.
- Tarayıcı kabulü, ardışık geri almalar arasında sunucu yanıtı işlenene ve Geri al yeniden etkinleşene kadar bekler. PostgreSQL revizyonu ve tarayıcı geçmişi ayrı gözlenir. Üç Vite/Chromium koşusu, 125 PostgreSQL testi ve `pnpm verify --maxWorkers=2` ile 1.672 test geçti.
- Klavye ile Geri al ve Yinele işlemleri tarayıcının ilgili düğmeyi etkinleştirmesini bekler. Üretim ve Vite ortamını içeren 24 senaryo ile `pnpm verify --maxWorkers=2` kapsamında 2.896 test geçti.


### P2-T05d — WebSocket taşıma
- [x] Durum
- Bağımlılık: P2-T05da
- Referans: §2.4, §2.5, ADR 0155
- Dosyalar: `packages/builder-core/src/client/{transport-ws,transport-http,draft-protocol,realtime-protocol}.ts` ve testleri, `packages/builder-core/src/index.ts`, `packages/postgres/src/draft-realtime*`
- İş: WebSocket işlem makbuzları, kopma sonrası aynı işlemin HTTP ile yeniden gönderimi, çevrimiçi üyelik ve seçim için istemci arayüzü.
- Kabul kriterleri: Başarılı işlem WebSocket makbuzuyla sonuçlanır. Kaybolan makbuz aynı işlemle tek kayıt olarak kurtarılır. İptal edilen çağrı HTTP'ye yeniden gönderilmez. Presence listesi seçim değişikliğini, kopuşu ve yeniden bağlantıyı gösterir.
- Doğrulama: Node ve Chromium taşıma testleri, gerçek PostgreSQL'de makbuz kaybından sonra bir HTTP tekrarının tek op kaydetmesi ve `pnpm verify --maxWorkers=2` (1.415 test) geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T05da — Tarayıcıda canlı taslak geçmişi
- [x] Durum
- Bağımlılık: P2-T05b, P2-T04
- Referans: §2.4, §2.5, ADR 0155
- Dosyalar: `packages/builder-core/src/client/transport-ws.ts` ve testleri, `packages/builder-core/src/index.ts`
- İş: Store revizyonuyla katıl, canlı geçmişi kullan, bağlantıyı sürdür ve gerektiğinde mevcut HTTP taşımasına dön.
- Kabul kriterleri: Başarılı katılımdan sonra kesintisiz uzak geçmiş HTTP isteği olmadan gelir. Kopunca HTTP polling sürer ve yeniden katılım store revizyonunu kullanır. `resync` güncel taslağı yükler ve yeniden katılır. Ayrılınca soket, polling ve zamanlayıcılar kapanır.
- Doğrulama: Node ve Chromium hedef testleri geçti. `pnpm verify --maxWorkers=2` 1.409 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T05 — İstemci store'u
- [x] Durum
- Bağımlılık: P2-T05a, P2-T05b, P2-T05c, P2-T05d
- Referans: §2.5
- Dosyalar: `packages/builder-core/src/client/{store,transport-ws,transport-http,history,clipboard,selection}.ts`
- İş: iyimser uygulama, bekleyen kuyruk, rebase, statekeeper ile undo/redo, seçim, pano, yeniden bağlanma.
- Kabul kriterleri: Ağ kesintisi sırasında yapılan 50 düzenleme bağlantı gelince sırayla gönderilir; undo sonrası uzak değişiklik bozulmaz (test senaryoları).

### P2-T06 — Renderer çekirdeği ve tasarım modu
- [x] Durum
- Bağımlılık: P2-T06a, P2-T06b
- Referans: `04 §5, §6`, `06 §8`, §2.6
- Dosyalar: `packages/renderer/src/{form-view,page-view,node-view,grid,field-shell,registry-client,design/*}.tsx`
- İş: şema + engine durumu → React ağacı; 12 kolon grid (CSS grid, mobilde tek kolon); `FieldShell` (label, açıklama, yardım, hata, aria); eklenti renderer'larını registry'den çözme; repeat (cards/table) ve section; `mode: 'design'` süslemeleri (seçim, tutamaçlar, rozetler, hayalet durumları); bilinmeyen tip için yer tutucu.
- Kabul kriterleri: `04 §14` örneği üç modda render olur; axe testi; RTL snapshot'ı.
- Doğrulama: `pnpm verify` geçti. Chromium yedi testte §14 örneğini üç kipte, kart ve tablo tekrarlarını, tasarım seçim etkileşimini, RTL snapshot'ını ve WCAG axe denetimini doğruladı.

### P2-T06a — Form ızgarası ve erişilebilir alan kabuğu
- [x] Durum
- Bağımlılık: Faz 1
- Referans: `04 §6`, `06 §8`, ADR 0148
- Dosyalar: `packages/renderer/src/{grid,field-shell}.tsx`, `index.ts`, stiller ve testleri
- İş: Form alanlarını 12 kolonluk yerleşimde mantıksal başlangıç ve satır akışıyla diz. Dar kapsayıcıda şema sırasını koruyarak tek kolona geç. Alan denetimini etiket, açıklama, yardım ve doğrulama mesajlarıyla bağla.
- Kabul kriterleri: Geniş yerleşimde span, start ve newRow uygulanır. Dar ekran veya canvas'ta yatay taşma olmaz. RTL başlangıcı sağdan hesaplanır. Koşullu alan kaldırıldığında diğer alanların odak ve DOM kimliği korunur. Klavye ve axe testi geçer.
- Doğrulama: Dondurulmuş kurulum, derleme, `pnpm verify` ve motor boyutu denetimi geçti. Chromium 764 ve 329 pikselde konumları, RTL yönünü, odak ve DOM kimliğini, erişilebilir açıklamaları ve axe sonucunu doğruladı.

### P2-T06b — Şema ağacı ve eklenti alanları
- [x] Durum
- Bağımlılık: P2-T06a
- Referans: `04 §5, §6, §8`, `05 §9`, `06 §8`, ADR 0149
- Dosyalar: `packages/renderer/src/{form-view,page-view,node-view,registry-client}.tsx` ve tarayıcı testi
- İş: Form ve sayfa ağacını engine anlık görüntüsüyle çiz. Kayıtlı renderer'ları tam alan tipi ve sürümle çöz. Bölüm, repeat satırları, koşullu görünürlük, doğrulama ve düzenleme sınırlarını renderer'a bağla.
- Kabul kriterleri: Eklenti alanları engine güncellemelerine tepki verir. Tasarım gösterimi gizli alanı çizer, doldurma gösterimi gizler. Salt okunur ve tasarım kiplerinde değer yazılmaz. Repeat satırları kendi yolunu kullanır. Tanınmayan alan tipinin yer tutucusu erişilebilir.
- Doğrulama: Dondurulmuş kurulum, derleme, SDK API raporu ve `pnpm verify` geçti. Chromium form ağacını, koşullu alanı, hatanın denetime bağlanmasını, repeat değer yolunu ve tasarımda odak engelini doğruladı.

### P2-T07a — `core-fields`: temel, seçim, tarih tipleri
- [x] Durum
- Bağımlılık: P2-T06, P2-T07a1, P2-T07a2, P2-T07a3, P2-T07a4, P2-T07a5, P2-T07a6, P2-T07a7, P2-T07a8, P2-T07a9, P2-T07a10, P2-T07a11, P2-T07a12, P2-T07a13, P2-T07a14, P2-T07a15, P2-T07a16, P2-T07a17, P2-T07a18, P2-T07a19, P2-T07a20, P2-T07a21, P2-T07a22, P2-T07a23, P2-T07a24
- Referans: `04 §6.2, §7`, `06 §3.1, §8`
- Dosyalar: `plugins/core-fields/src/types/{text,textarea,richtext,number,money,email,phone,url,select,multiselect,radio,checkboxes,checkbox,toggle,rating,scale,matrix,date,time,datetime,daterange}.ts(x)`
- İş: her tip için shared tanım (propsSchema, defaultProps, valueSchema, exprType, normalize, isEmpty, validate, export, ai), runtime renderer, gerekiyorsa özel inspector. Telefon için E.164 normalizasyonu (ülke metadatası `locales.registerPhoneMeta` ile; `locale-en` varsayılanları).
- Kabul kriterleri: Conformance kit'ten geçer; her tip için klavye ve ekran okuyucu testleri.
- Doğrulama: Standart katalogdaki 21 tip eklenti conformance'dan geçti. Alt görevlerin Chromium senaryoları alanların klavye etkileşimlerini, erişilebilir ad ve açıklamalarını, gerçek taslak ayarlarını ve motorla önizlemeyi kapsar. Doğrulamasız ve yerel planlı telefon girişleri, yayımlama kilidi ve temiz dağıtım P2-T07a24'te sınandı.

### P2-T07a1 — Tek ve çok satırlı metin alanları
- [x] Durum
- Bağımlılık: P2-T06
- Referans: `04 §6, §7`, `06 §3.1, §8`, ADR 0151
- Dosyalar: `plugins/core-fields/src/types/{text,textarea}.ts`, ortak metin tanımı, kayıt girişleri ve testleri
- İş: Metin ile çok satırlı metnin alan tanımlarını, doğrulamasını, dışa aktarımını, paletini ve erişilebilir React denetimlerini bağla.
- Kabul kriterleri: Runtime ve sunucu aynı metni normalleştirir. Karakter sınırı doğrudan API verisi için de uygulanır. Klavyeyle sırayla girilir. Salt okunur/gizli alan davranışı ve erişilebilir açıklama öznitelikleri korunur. İki tip conformance'dan geçer.
- Doğrulama: Dondurulmuş kurulum, eklenti paketi ve conformance, SDK API raporu ve `pnpm verify` geçti. Chromium klavye sırasını, maske biçimini, çok satırlı alan yüksekliğini, açıklama bağlantısını ve salt okunur denetimleri doğruladı.

### P2-T07a2 — Sayı alanı
- [x] Durum
- Bağımlılık: P2-T06, P2-T07a1
- Referans: `04 §7, §9`, `06 §3.1, §8`, ADR 0159
- Dosyalar: `plugins/core-fields/src/{types/number,number-control,register,builder,runtime,server}.*`, paket ve dağıtım sürümü, tarayıcı ve API testleri
- İş: Sonlu sayısal değer, kapsam ve hassasiyet doğrulaması, birim ve yerel ayırıcıyla erişilebilir giriş, palet kaydı.
- Kabul kriterleri: Sayı türü, sınırlar ve artımlar hem sunucuda hem ortak tanımda uygulanır. Klavyeyle düzenleme sayısal değeri korur. Odak dışı gruplanmış biçim, birim açıklaması ve salt okunur davranış Chromium'da doğrulanır.
- Doğrulama: Eklenti conformance, Node sayı doğrulaması, Chromium birim ve klavye testi, Vite ve üretim düzenleyicisinde sayı ekleme ve kayıt, `pnpm verify --maxWorkers=2` (1.419 test) geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a3 — Derecelendirme ve puan ölçeği
- [x] Durum
- Bağımlılık: P2-T07a2
- Referans: `04 §7, §9`, `06 §3.1, §8`, ADR 0160
- Dosyalar: `plugins/core-fields/src/types/{number,numeric-value,rating,scale}.*`, `plugins/core-fields/src/{score-controls,register,builder,runtime}.*`, Radix RadioGroup görünümü, conformance DOM fixture'ı, sürüm ve testler
- İş: Derecelendirme ve NPS dahil puan ölçeğini ortak tam sayı sözleşmesi ve klavyeli Radix seçimleriyle bağla.
- Kabul kriterleri: Aralık dışı ve kesirli değerler reddedilir. Sıfır puan boş sayılmaz. Klavye ile puan seçilir, uç etiketleri erişilebilir ve geniş ölçek sayı denetimine geçer.
- Doğrulama: Eklenti conformance, Node alan sözleşmesi ve Chromium denetimleri geçti. Üretim ve Vite düzenleyicisinde alanlar eklendi, kaydedildi ve önizlemede klavyeyle seçildi. `pnpm verify --maxWorkers=2` 1.430 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a4 — Saat alanı
- [x] Durum
- Bağımlılık: P2-T07a3, P2-T09a
- Referans: `04 §7`, `06 §3.1, §8`, ADR 0172
- Dosyalar: core-fields saat tanımı ve arayüzü, katalog kaydı ve sürümü, Chromium ve alan testleri
- İş: Saat biçimi, dahili sınırları ve dakika adımını doğrula. Palet ve önizlemede yerleşik saat denetimini bağla.
- Kabul kriterleri: Standart saat değeri ve dakika adımı ortak doğrulamadan geçer. Aralık dışı değer reddedilir. Saat alanı taslağa kaydolur ve önizleme değeri taslak revizyonunu değiştirmez.
- Doğrulama: Eklenti conformance, Node saat doğrulaması ve iki Chromium düzenleyici senaryosu geçti. Alt/üst sınır, dakika adımı ve gerçek önizleme değeri sınandı. `pnpm verify --maxWorkers=2` 1.436 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a5 — Web adresi ve protokol seçenekleri
- [x] Durum
- Bağımlılık: P2-T07a4, P2-T09a
- Referans: `04 §7`, `06 §3.1, §8`, ADR 0181
- Dosyalar: core-fields URL tanımı ve arayüzü, katalog enum dizisi ve alan seçenekleri, eklenti sürümü, Chromium ve alan testleri
- İş: Standart URL denetimini ve HTTP/HTTPS değer doğrulamasını bağla. Enum dizilerini mevcut toplu ayarlar formunda Radix onay kutuları olarak göster.
- Kabul kriterleri: Yalnız izin verilen mutlak web adresleri geçer. Ayarlar en az bir protokol ister. HTTPS seçimi gerçek önizlemeye uygulanır ve hatalı deneme değerleri taslağa yazılmaz.
- Doğrulama: Eklenti conformance ve yedi hedef test geçti. Üretim ve Vite Chromium koşuları Radix ile protokol değişikliğini, boş seçimin reddini ve HTTPS önizleme doğrulamasını sınadı. `pnpm verify --maxWorkers=2` 1.458 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a6 — Statik tek seçim ve seçenek listesi
- [x] Durum
- Bağımlılık: P2-T07a5, P2-T09a
- Referans: `04 §6.2, §7`, `06 §3.1, §8`, ADR 0186
- Dosyalar: ortak SDK seçenek şeması, core-fields tek seçim tanımı ve arayüzü, builder seçenek düzenleyicisi, Radix RadioGroup, eklenti sürümü ve testler
- İş: Statik radyo seçeneklerini SDK'daki Option şemasıyla kaydet. Formun varsayılan dilinde seçenek ekle, düzenle ve kaldır. Değişen seçenekler mevcut toplu işlemle kaydolur.
- Kabul kriterleri: Anahtarlar ve diğer dil etiketleri korunduğu halde görünen seçenekler düzenlenebilir. Geçersiz veya yinelenen değerler reddedilir. Klavye ile seçim görülür. Önizleme hiçbir cevap revizyonu yazmaz.
- Doğrulama: SDK API raporu, eklenti conformance, yedi hedef test ve `pnpm verify --maxWorkers=2` ile 1.460 test geçti. Chromium klavye seçimini, seçenek ekleme odağını, mobil yerleşimi ve PostgreSQL'de kararlı değerleri doğruladı. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a7 — Açılır tek seçim ve arama
- [x] Durum
- Bağımlılık: P2-T07a6
- Referans: `04 §6.2, §7`, `06 §3.1, §8`, ADR 0187
- Dosyalar: core-fields ortak tek seçim sözleşmesi ve açılır denetim, yönetim çevirileri, plugin sürümü ve testler
- İş: Statik seçenekleri açılır Radix denetimine bağla. Arama seçeneğinde ortak Combobox'ı kullan. İsteğe bağlı seçimi temizle.
- Kabul kriterleri: Standart ve aranabilir denetimler klavyeyle aynı değeri seçebilir. Geçersiz değer reddedilir. Arama, seçim ve temizleme taslak revizyonu oluşturmaz.
- Doğrulama: Eklenti conformance, beş hedef test ve `pnpm verify --maxWorkers=2` ile 1.461 test geçti. Chromium Radix denetiminde klavye seçimini, aranabilir listede filtre ve temizlemeyi ve değişmeyen PostgreSQL revizyonunu doğruladı. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a8 — Birden fazla seçenek için onay kutuları
- [x] Durum
- Bağımlılık: P2-T07a6, P2-T07a7
- Referans: `04 §6.2, §7`, `06 §3.1, §8`, ADR 0188
- Dosyalar: core-fields çoklu seçenek tanımı ve arayüzü, Radix onay kutusu grubu, yönetim çevirileri, plugin sürümü ve testler
- İş: Statik seçenekleri çoklu değer olarak sakla. Grup düzenini ve alt/üst sınırı mevcut seçenek formuyla düzenle.
- Kabul kriterleri: Yalnız geçerli benzersiz değerler kabul edilir. Alt ve üst sınır uygulanır. Klavyeyle seçim ve kaldırma çalışır. Önizleme deneme değerlerini taslağa yazmaz.
- Doğrulama: Eklenti conformance, dört hedef test ve `pnpm verify --maxWorkers=2` ile 1.463 test geçti. Üretim ve Vite Chromium koşuları seçenek düzenlemeyi, bir alt sınır hatasını, üst sınıra ulaşınca seçim kilidini ve değişmeyen PostgreSQL revizyonunu doğruladı. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a9 — Birden fazla seçenek için açılır liste
- [x] Durum
- Bağımlılık: P2-T07a8
- Referans: `04 §6.2, §7`, `06 §3.1, §8`, ADR 0191
- Dosyalar: core-fields ortak çoklu seçim sözleşmesi ve açılır denetim, UI seçim bileşenleri, yönetim çevirileri, plugin sürümü ve testler
- İş: Birden fazla kalıcı değeri açık kalan Radix seçim menüsüyle düzenle. Kapalı durumda seçilileri özetle. Alt ve üst sınırları liste görünümüyle ortak kullan.
- Kabul kriterleri: Menü açma, birden fazla değer seçme veya kaldırma ve kapama klavyeyle çalışır. Kapatınca odak geri gelir ve sayı sınırı doğrulanır. Seçili değerler taslak revizyonunu değiştirmez.
- Doğrulama: Eklenti conformance, beş hedef test ve `pnpm verify --maxWorkers=2` ile 1.466 test geçti. Üretim ve Vite Chromium koşuları açık menüde çoklu seçimi, kapamada odağı ve alt sınırı, erişilebilir seçili etiketleri ve değişmeyen PostgreSQL revizyonunu doğruladı. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a10 — Takvimle tarih seçimi
- [x] Durum
- Bağımlılık: P2-T07a4, P2-T07a7
- Referans: `02 §5, §8`, `04 §6.3, §7`, `06 §3.1, §8`, ADR 0005, ADR 0193
- Dosyalar: core-fields tarih alanı, UI tarih seçici, Kairos bağımlılıkları, yönetim çevirileri, plugin sürümü ve testler
- İş: Date-only değeri ortak şema ve Radix takvim açılır paneliyle seç. Ay ve klavye gezinmesini, yıl girişini, isteğe bağlı temizlemeyi ve hafta sonu sınırını bağla.
- Kabul kriterleri: Artık gün ve ay geçişi doğru çalışır. İzin verilmeyen hafta sonu tarayıcı ve motor tarafından reddedilir. Tarih saat dilimi değişiminden etkilenmez. Önizleme deneme değeri taslak revizyonu yazmaz.
- Doğrulama: Dondurulmuş kurulum, eklenti conformance, iki saat diliminde yedişer hedef test ve `pnpm verify --maxWorkers=2` ile 1.474 test geçti. Üretim ve Vite Chromium koşuları takvim odağı, ay ve yıl geçişi, 29 Şubat seçimi ve temizlemeyi sınadı. Özel dil etiketiyle takvim axe denetiminden geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a11 — Kompakt derecelendirme ve puan denetimi
- [x] Durum
- Bağımlılık: P2-T07a3, P2-T08ad
- Referans: `04 §7`, `06 §8`, ADR 0160, ADR 0195
- Dosyalar: Radix RadioGroup, core-fields puan denetimleri, plugin sürümü ve Chromium senaryosu
- İş: Simge derecelendirmesini erişilebilir yıldız ve kalplerle göster. Puan seçeneklerini genişliğe göre sarılan yatay sıraya al.
- Kabul kriterleri: 390 px önizlemede beş simge tek sıraya sığar. Seçim ve klavyeyle yön değiştirme dolu simgeleri günceller. Ölçek satıra sarılır ve sıfır puan seçilebilir. Önizleme taslak revizyonunu değiştirmez.
- Doğrulama: Eklenti conformance, iki Chromium koşusu ve `pnpm verify --maxWorkers=2` ile 1.474 test geçti. Telefon önizlemesinde simge konumları, sarılan sayı satırları, ok tuşuyla değişen puan, seçilen sıfır ve değişmeyen taslak revizyonu doğrulandı. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a11a — Mobil tasarım kartındaki alan genişliğini koru
- [x] Durum
- Bağımlılık: P2-T07a11
- Referans: §2.6, ADR 0686
- Dosyalar: renderer alan kabuğu, tasarım kartı stilleri ve Chromium testi
- Kabul kriterleri: 360–390 piksel mobil tuvalde beş yıldız tek sırada görünür. Uzun alan etiketi taşıma ve seçim düğmelerinin yanında sarılır. Alan denetimi düğmelerin altında başlar.
- Doğrulama: Üretim Chromium testinde 360, 375 ve 390 pikselde beş yıldız aynı sıraya sığdı. Uzun etiket ile 3 rem tema düğmeleri çakışmadı. `pnpm verify --maxWorkers=2` ile 2.476 genel test ve altı süre testi geçti.

### P2-T07a12 — E-posta girişi ve hassas alan varsayılanı
- [x] Durum
- Bağımlılık: P2-T07a1, P2-T07a5
- Referans: `04 §7`, `06 §3.1, §8`, `07 §4.4`, ADR 0198
- Dosyalar: core-fields e-posta tanımı ve arayüzü, alan katalog sözleşmesi, SDK ve builder paleti, plugin sürümü ve testler
- İş: E-posta adresini ortak şemayla doğrula ve standart mobil e-posta klavyesini kullan. Eklentinin PII varsayılanını katalog üzerinden yeni alana uygula.
- Kabul kriterleri: Biçimsiz adres reddedilir. Alan adı normalize olurken yerel bölüm korunur. Yeni alanın hassas işareti PostgreSQL taslağına yazılır. Önizleme değeri taslak revizyonunu değiştirmez.
- Doğrulama: Eklenti conformance, dört hedef test ve `pnpm verify --maxWorkers=2` ile 1.476 test geçti. Üretim ve Vite Chromium koşuları e-posta denetimini, biçim hatasını, alan adı normalizasyonunu ve PostgreSQL'de hassas alan varsayılanını doğruladı. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a13 — Aç veya kapat alanı
- [x] Durum
- Bağımlılık: P2-T07a12, P2-T09a
- Referans: `04 §7, §9`, `06 §3.1, §8`, ADR 0199
- Dosyalar: core-fields boolean alanı, Radix Switch arayüzü, yönetim çevirileri, plugin sürümü ve testler
- İş: Boolean yanıtı Radix Switch ile seç. Durum metinlerini alan seçeneklerinde düzenle. Zorunlu anahtarda doğrudan kapalı yanıtı sun.
- Kabul kriterleri: `false` geçerli bir yanıt ve `null` yanıtsız değerdir. Klavyeyle iki durum seçilir ve metin değişir. Zorunlu alan kapalı yanıtı kabul eder. Önizleme taslak revizyonu yazmaz.
- Doğrulama: Eklenti conformance, üç hedef test ve `pnpm verify --maxWorkers=2` ile 1.477 test geçti. Üretim ve Vite Chromium koşuları iki boolean durumu, erişilebilir durum metnini, doğrudan kapalı yanıtı, odağı ve taslak revizyonunu sınadı. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a14 — Onay kutusu ve bağlantılı açıklama
- [x] Durum
- Bağımlılık: P2-T07a13, P2-T09a
- Referans: `04 §7, §9`, `06 §3.1, §8`, ADR 0200
- Dosyalar: core-fields onay tanımı ve arayüzü, SDK Text API raporu, builder metin haritası editörü, yönetim çevirileri, plugin sürümü ve testler
- İş: Radix Checkbox ile açık onayı seç. Yerel metin haritasını alan seçeneklerinde düzenle, HTTP ve HTTPS Markdown bağlantılarını React bağlantıları olarak göster.
- Kabul kriterleri: Zorunlu onay kaldırılınca motor hata verir. Onay metni ve bağlantı klavyeyle erişilebilir. Başka dil kayıtları korunur. Tanınmayan bağlantı düz metin olarak kalır.
- Doğrulama: SDK API raporu, eklenti conformance, dört hedef test ve `pnpm verify --maxWorkers=2` ile 1.479 test geçti. Üretim ve Vite Chromium koşuları klavye odağı, koşul bağlantısı, zorunlu onay, korunmuş Türkçe metin ve değişmeyen taslak revizyonunu doğruladı. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a15 — Uluslararası telefon girişi
- [x] Durum
- Bağımlılık: P2-T07a12, P2-T07a14
- Referans: `04 §6.2, §7`, `06 §3.1, §8`, ADR 0209
- Dosyalar: core-fields telefon tanımı ve arayüzü, palet, yönetim çevirileri, plugin sürümü ve testler
- İş: Ülke kodlu telefon numarasını mobil telefon klavyesiyle al. Boşluk ve yaygın ayırıcıları normalleştir, sonuçta `+` ve en çok 15 rakam sakla. Alanın hassas varsayılanını katalogdan uygula.
- Kabul kriterleri: Biçimli telefon yazarken korunur, odağı bırakınca standart hale gelir. Ülke kodu olmayan veya biçimi hatalı numara geçersizdir. Yeni alanın hassas işareti PostgreSQL taslağına yazılır. Önizleme revizyon yazmaz.
- Doğrulama: Eklenti conformance, üç hedef test ve `pnpm verify --maxWorkers=2` ile 1.493 test geçti. Üretim ve Vite Chromium koşuları mobil telefon denetimini, ülke kodu açıklamasını, odak dışındaki normalizasyonu ve PostgreSQL hassas alan varsayılanını doğruladı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a16 — Tek takvimle tarih aralığı
- [x] Durum
- Bağımlılık: P2-T07a10, P2-T07a15, P2-T09a
- Referans: `04 §6.2, §7`, `06 §3.1, §8`, ADR 0210
- Dosyalar: ortak tarih şeması ve DateRangePicker, core-fields aralık tanımı ve arayüzü, yönetim çevirileri, plugin sürümü ve testler
- İş: Radix takviminde başlangıç ve bitişi seç. Aralığı seçme sırasında duyur, tamamlanan günleri işaretle ve yalnız tamamlanmış aralığı dışa ver. Yönetimden en az ve en çok geçen gün sayısını düzenle.
- Kabul kriterleri: Yarım seçim Escape ile iptal edilir. Klavyeyle iki tarih seçilir ve odak düğmeye döner. Ters sırada seçilen iki gün kronolojik yazılır. Eşit tarihler sıfır gün, farklı tarihler UTC takvim günü farkıdır. Sınırların iki ucu geçerlidir ve tarayıcı ile sunucu aynı kuralları uygular.
- Doğrulama: Eklenti conformance, beş hedef test ve `pnpm verify --maxWorkers=2` ile 1.494 test geçti. Üretim ve Vite Chromium koşuları iki gün arasındaki seçimi, Escape ile iptali, odak dönüşünü, alt sınır hatasını ve PostgreSQL ayarlarını doğruladı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a17 — Satır bazlı seçim matrisi
- [x] Durum
- Bağımlılık: P2-T07a8, P2-T07a16, P2-T09a
- Referans: `04 §6.2, §7`, `06 §3.1, §8`, ADR 0211
- Dosyalar: core-fields matris tanımı ve arayüzü, alan seçenekleri, yönetim çevirileri, plugin sürümü ve testler
- İş: Matrisin satırlarını ve ortak seçeneklerini düzenle. Her satırda seçilen moda göre Radix tekli ya da çoklu seçim göster.
- Kabul kriterleri: Satırlar ayrı cevaplanır. Klavyeyle aynı satırda seçenek değiştirilir veya çoklu seçim yapılır. Bilinmeyen satır ve sütun kimlikleri reddedilir. Satır ve sütun etiketleri ve seçim modu PostgreSQL taslağıyla açılır. Dar ekranda seçenekler taşmadan görünür.
- Doğrulama: Üretim ve Vite Chromium koşuları, ortak alan testi ve `pnpm verify --maxWorkers=2` ile 1.495 test geçti. 390 piksel görünüm, tek satırın temizlenmesi ve PostgreSQL'de kararlı kimliklerin korunması doğrulandı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a18 — Yerelleştirilmiş para girişi
- [x] Durum
- Bağımlılık: P2-T07a2, P2-T07a17, P2-T09a
- Referans: `04 §7, §9`, `05 §6`, `06 §3.1, §8`, ADR 0212
- Dosyalar: core-fields para tanımı ve denetimi, ortak para hassasiyeti, SDK dışa aktarımları, yönetim çevirileri, plugin sürümü ve testler
- İş: Alan seçeneklerinde para kodunu yapılandır. Tutarı form dilinde düzenle ve kesin alt birim tamsayısı olarak sakla.
- Kabul kriterleri: Türkçe ondalık ayracı ve yerel rakamlar çalışır. Para kodu ve hassasiyet kuralları ortaktır. Fazla basamaklar ve güvenli tamsayı aralığı dışı değerler geçersizdir. Boş, sıfır, negatif ve salt okunur tutarlar ayrı davranır. Tutar en yüksek güvenli alt birimde görüntülenirken yuvarlanmaz.
- Doğrulama: Dört hedef test, SDK API raporu, eklenti conformance ve `pnpm verify --maxWorkers=2` ile 1.497 test geçti. Üretim ve Vite Chromium koşuları para kodu ayarını, JPY için kesir hatasını, hatalı metnin görünür kalmasını ve odakla değişen gruplamayı doğruladı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a18a — Para hassasiyet yardımcısını doğrula

- [x] Durum
- Bağımlılık: P2-T07a18
- Referans: `04 §7`, `06 §3.1`
- Dosyalar: `packages/schema/src/money.test.ts`
- İş: Para kodu başına azami basamak sayısını doğrulayan yardımcıya birim testi ekle.
- Kabul kriterleri: İki, üç ve sıfır basamaklı para kodları doğru hassasiyeti verir. Üç harfli olmayan kod reddedilir.
- Doğrulama: `packages/schema/src/money.ts` satır kapsamı %0'dan %100'e çıktı. Node ve Chromium projelerinde üç test geçti.

### P2-T07a19 — Tarih sınırlarını formdaki cevaplara bağla
- [x] Durum
- Bağımlılık: P2-T07a10, P2-T09a, P2-T10h
- Referans: `04 §6.3, §7`, `05 §3, §4, §9`, `06 §3.1, §8`, ADR 0216
- Dosyalar: SDK alan sözleşmesi ve API raporu, engine alan durumu, sunucu katkı adaptörü, Radix takvimi, tarih alanı, düzenleyici seçenekleri ve testler
- İş: Tarih alanının alt ve üst sınırını WFX ile başka bir tarih alanına veya `$today` bağla. Takvimi aynı sınırlarla kısıtla ve motorda doğrula.
- Kabul kriterleri: Boş başvuru sınır koymaz. Bağlı alan değiştiğinde takvim anında geçerli günleri yansıtır ve eski değer görünür kalır. İki sınır dahildir. Ters aralıkta gün seçilemez. Geçersiz ifade kaydedilemez. Aynı kurallar sunucu denetiminde çalışır.
- Doğrulama: 10 hedef test, SDK API raporu ve eklenti conformance geçti. Üretim ve Vite Chromium koşuları yanlış tipin kaydedilmediğini, bağlı alt sınırı, `$today` üst sınırını ve önceki yanıtı koruyan ters aralığı doğruladı. `pnpm verify --maxWorkers=2` 1.506 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a20 — Saat dilimli tarih ve saat alanı
- [x] Durum
- Bağımlılık: P2-T07a4, P2-T07a19, P2-T09a
- Referans: `02 §8`, `04 §7, §9`, `05 §4`, `06 §3.1, §8`, ADR 0217
- Dosyalar: core-fields tarih-saat şeması ve denetimi, saat dilimi seçenekleri, eklenti sürümü, çeviriler ve testler
- İş: Radix takvimi ve saat girişini birleştir. İstenen saat diliminde atlanan ve yinelenen duvar saatlerini göster. Kaydedilen yanıtı UTC olarak taşı.
- Kabul kriterleri: Saat dilimi ayarı aranarak seçilir. Eksik tarih veya saat yanıt sayılmaz. Var olmayan yerel zaman reddedilir. Yinelenen saat için iki UTC karşılığı seçilebilir. Ekrandaki zaman kayıtlı anda kullanılan saat dilimiyle eşleşir.
- Doğrulama: Dondurulmuş kurulum, eklenti conformance, beş hedef test ve `pnpm verify --maxWorkers=2` ile 1.509 test geçti. Üretim ve Vite Chromium koşuları saat dilimi aramasını, New York'ta atlanan ve yinelenen saatleri, seçilen UTC farkını ve PostgreSQL ayarını doğruladı. Küresel Temporal bulunmayan Node 24 koşusunda da yinelenen saatin ikinci karşılığı doğrulandı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a21 — Biçimli metin alanı
- [x] Durum
- Bağımlılık: P2-T07a1, P2-T07a20, P2-T09a
- Referans: `02 §8`, `04 §7, §9`, `06 §3.1, §8`, ADR 0218
- Dosyalar: core-fields biçimli belge şeması ve Lexical React düzenleyici, Radix araç çubuğu, çeviriler, plugin sürümü ve testler
- İş: Paragraf, kalın, eğik, düz liste ve web bağlantısı düzenle. İzin verilen biçimleri ve uzunluğu alan ayarlarına bağla.
- Kabul kriterleri: Biçimleme ve bağlantı klavyeyle kullanılabilir. Kayıt HTML içermeyen ortak şemayı izler. İzin dışı biçimler ve fazla uzun metin motor tarafından reddedilir. Salt okunur görünüm izinli biçimi korur. Dışa aktarım düz metindir.
- Doğrulama: Dondurulmuş kurulum, üç hedef test, eklenti conformance ve `pnpm verify --maxWorkers=2` ile 1.512 test geçti. Chromium klavye odağıyla biçimlemeyi, bağlantıyı, numaralı listeyi ve salt okunur belgeyi doğruladı. Gerçek üretim ve Vite düzenleyici koşuları biçim seçeneğinin PostgreSQL'de saklandığını ve önizlemede uygulandığını doğruladı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a21a — Biçimli metinde düz pano verisini doğrula

- [x] Durum
- Bağımlılık: P2-T07a21
- Referans: `04 §7`, ADR 0218, ASVS 1.3.1
- Dosyalar: biçimli metin Chromium testi ve ASVS kanıtı
- Kabul kriterleri: Yalnız HTML içeren pano verisi belgeye girmez. Pano HTML ve düz metin içerdiğinde düz metin belgeye kaydedilir. Metindeki etiket karakterleri düzenleme ve salt okunur kiplerinde görünür metin olarak kalır.
- Doğrulama: Dört Chromium ve Node biçimli metin testi ile beş ASVS envanter testi geçti. Chromium HTML içeren ve düz metin içeren panoları belge modeli ve salt okunur görünüm üzerinden doğruladı.

### P2-T07a22 — Seçilebilir para birimleri ve tutar sınırları
- [x] Durum
- Bağımlılık: P2-T07a18, P2-T07a21, P2-T08aq, P2-T09a
- Referans: `04 §7, §9`, `06 §3.1, §8`, ADR 0219
- Dosyalar: core-fields para alanı, katalog özellikleri ve inspector, çeviriler, plugin sürümü ve testler
- İş: Alan ayarlarından ek para birimlerini arayarak seç ve kesin ondalık tutar sınırları gir. Birden çok birim açıldığında katılımcının Radix listesinden seçim yapmasını sağla.
- Kabul kriterleri: Tek birimli form aynı şekilde açılır. Ek birim ve sınırlar gerçek taslağa kaydolur. Sınırların iki ucu geçerlidir ve tarayıcı ile sunucu aynı kuralları uygular. Birim seçimi ana birim tutarını korur; yuvarlama gerektiren tutar görünür ve geçersiz kalır. Dışa aktarım seçilen birimi taşır.
- Doğrulama: Dondurulmuş kurulum, dört alan testi, eklenti conformance, iki Chromium senaryosu ve `pnpm verify --maxWorkers=2` ile 1.515 test geçti. Üretim ve Vite düzenleyici koşuları klavyeyle TRY eklemeyi, kayıtlı JPY ve TRY ayarlarını, dahil alt sınırı ve dar hassasiyete geçince saklanan geçersiz metni doğruladı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07a22a — Ortak para şemasında kesin alt birim aralığını doğrula

- [x] Durum
- Bağımlılık: P2-T07a22
- Referans: `02 §5`, `04 §9`, ADR 0212, ADR 0219, ADR 1639, ASVS 1.4.2
- Dosyalar: ortak para şeması, WFX ve para alanı tüketicileri, sınır testleri ve ASVS kanıtı
- Kabul kriterleri: Ortak şema pozitif ve negatif güvenli tamsayı sınırlarını dahil kabul eder, aralık dışındaki tutarları reddeder ve JSON Schema'da iki sınırı bildirir. Sıfır ve negatif form tutarları geçerlidir. Ödeme teklifi yalnız pozitif tutarları kabul eder.
- Doğrulama: Vld tamsayı şeması iki sınırı zaten uyguluyordu. Sınır testleri eklendi ve tüketicilerdeki tekrarlı kontroller kaldırıldı. Node ve Chromium'da 155 hedefli test ile SDK API raporu denetimi geçti.

### P2-T07a23 — Ülke metadatasını alan bağlamına bağla
- [x] Durum
- Bağımlılık: P2-T07a15, P2-T07a22, P2-T08aq
- Referans: `04 §7`, `06 §8, §11`, ADR 0223
- Dosyalar: engine alan çalışma bağlamı, izomorfik yerelleştirme veri şeması, SDK ve kernel API'leri, renderer ve katalog entegrasyonu, ortak testler
- İş: Etkin yerelleştirme katkılarını motor ve alan denetimlerine salt okunur kayıt olarak geçir.
- Kabul kriterleri: Telefon verisi aynı katkılardan aynı sırayla çözülür. Ülkeye özgü eklenti varsayılan kaydı değiştirir. Alanın normalizasyonu ve doğrulaması kayıtla çalışır. Kayıt WFX değerlerine veya taslak şemasına yazılmaz ve mevcut alan tiplerinin çalışması korunur.
- Doğrulama: Dondurulmuş kurulum, SDK API raporu, 22 hedef test, iki PostgreSQL API testi ve `pnpm verify --maxWorkers=2` ile 1.526 test geçti. Chromium gerçek eklenti renderer'ında ülke verisini okudu. PostgreSQL taslak denetimi etkin katkıyı aldı ve kapalı katkıyı kapsam dışı bıraktı. Motor testi yerel ve gönderim kipinde aynı kayıtla normalizasyonu doğruladı.

### P2-T07a24 — Yerel numara ve ülke seçici
- [x] Durum
- Bağımlılık: P2-T07a23, P2-T09a, P2-T13b
- Referans: `04 §7`, `06 §8, §11`, `phase-3 §2.17`, ADR 0224
- Dosyalar: locale-en başlangıç katkıları, core-fields telefon alanı ve renderer, ayarlar, yayın bağımlılıkları, birinci parti paket listesi, dağıtım ve testler
- İş: Phone prop'larından etkin ülke planlarını seç. Yerel giriş ve ülke seçiciyi E.164 normalizasyonuna bağla. Kullanılmış plan eklentilerini sürüm kilidine ekle.
- Kabul kriterleri: Yerel ve uluslararası biçimler ortak tanımda tek gösterime döner. Alan ayarları ve ülke seçici klavyeyle kullanılır. Geçersiz ulusal biçim reddedilir. Ülke ayarı bulunmayan alan uluslararası biçimde çalışır. Kayıtlı sürüm gerekli ülke katkısını kilitler. Temiz dağıtım birinci parti paket listesini ve eklenti kilidini doğrular.
- Doğrulama: Dondurulmuş kurulum, SDK API raporu, iki alan testi, iki eklenti conformance, `pnpm verify --maxWorkers=2` ile 1.528 test ve `pnpm test:db --maxWorkers=2` ile 60 test geçti. Üretim ve Vite düzenleyici koşuları klavyeyle ülke seçimini, yerel giriş hatasını, E.164 sözleşmesini ve yayımlanmış eklenti kilidini doğruladı. Temiz Compose kurulum ve yeniden açılış denetimi geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07b — `core-fields`: yapısal, medya, hesaplanan; `core-display`; `core-validators`
- [x] Durum
- Bağımlılık: P2-T07a, P2-T07b1, P2-T07b2, P2-T07b3, P2-T07b4, P2-T07b5, P2-T07b6, P2-T07b7, P2-T07b8, P2-T07b9, P2-T07b10, P2-T07b11, P2-T07b12, P2-T07b13, P2-T07b14, P2-T07b15, P2-T07b16, P2-T07b17
- Referans: `04 §6.1, §7`
- Dosyalar: `plugins/core-fields/src/types/{section,repeat,file,image,signature,drawing,address,hidden,computed}.tsx`, `plugins/core-display/*`, `plugins/core-validators/*`
- İş: section, repeat (kart/tablo, ekle/sil/sırala), medya tiplerinin tasarım modu ve salt okunur görünümü (gerçek yükleme Faz 3), imza ve çizim tuvali (yerel önizleme), adres (ülke formatı registry'den), hidden, computed; display tipleri; validator'lar: `min-length`, `max-length`, `min`, `max`, `pattern` (regex güvenliği), `email-domain`, `expr` (ifade tabanlı), `unique-in-repeat`, `date-range`, `file-type`, `file-size`.
- Kabul kriterleri: Conformance; repeat'te 50 öğe ile kaydırma akıcı (React profili < 16 ms/etkileşim).
- Doğrulama: Alt görevler yapısal, medya, adres, hesaplanan ve gizli alanları, beş içerik bloğunu ve doğrulama kurallarını kapsar. İki izole React Profiler testi, 50 satırlı kart ve tablo tekrarlarında kaydırmanın render üretmemesini ve düzenleme ile taşımanın medyan 16 ms sınırında kalmasını doğruladı. Üç çekirdek eklenti conformance denetiminden geçti.

### P2-T07b1 — Form bölümü ve bölüm içinde alan ekleme
- [x] Durum
- Bağımlılık: P2-T07a, P2-T06, P2-T08ad, P2-T09a
- Referans: §2.6, `04 §6, §7`, `06 §3.1`, ADR 0225
- Dosyalar: core-fields bölüm katkısı, builder paleti ve tuval ekleme hedefi, renderer bölüm yerleşimi, geliştirme bağımlılığı ayarı, çeviriler ve testler
- İş: Bölümü paletten ekle, çerçeveyi ve açılır görünümü ayarlardan düzenle. Seçili bölüm bağlamında paletten eklenen alanları bölüme yerleştir.
- Kabul kriterleri: Başlık, açıklama ve çocuk alanlar önizlemede görünür. Açılır bölüm klavyeyle kapanır ve doğrulama hatasında açılır. Düzenleyicide ekleme, çoğaltma ve geri alma bölüm ağacını korur. Kayıt yolunda ek bölüm anahtarı bulunmaz.
- Doğrulama: SDK API raporu, 15 hedef test, eklenti conformance, dört Chromium senaryosu ve `pnpm verify --maxWorkers=2` ile 1.531 test geçti. Üretim ve Vite PostgreSQL senaryoları iki çocuk alan eklemeyi, bölümü çoğaltıp geri almayı, yeniden yüklemeyi, önizlemede klavye ve 390 piksel görünümü sınadı. Renderer testi kapalı bölümün hatada açıldığını ve alan cevabının kendi yolunda kaldığını doğruladı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07b2 — Tekrarlanan grubu kur ve ayarla
- [x] Durum
- Bağımlılık: P2-T07b1, P2-T08, P2-T09a
- Referans: `04 §6.1, §7`, `06 §3.1`, ADR 0150 ve ADR 0229
- Dosyalar: core-fields repeat, schema ve SDK, palet ve tuval yerleşimi, renderer repeat, çeviriler ve tarayıcı senaryosu
- İş: Paletten tekrarlanan grup ekle. Alanları örnek satırın içine yerleştir. Satır sınırlarını, kart veya tabloyu, etiketleri ve dinamik satır sayısını ayarla.
- Kabul kriterleri: Grup ve çocukları yayın denetiminden geçer. Geçersiz sınır veya ifade taslak revizyonu üretmez. Önizleme ekleme ve silmeyi sınırlar. Dinamik sayıyı azaltıp geri artırmak yazılan satır yanıtını korur.
- Doğrulama: SDK API raporu, core-fields conformance, `pnpm verify --maxWorkers=2` ile 1.545 test ve üretim/Vite kipinde sekiz Chromium/PostgreSQL koşusu geçti. Tarayıcı denetimi palet tıklamasını ve sürüklemeyi, sınır hatası, satır etiketleri, sayısal başvuru, yayın denetimi ve gizli satır yanıtının geri gelmesini sınadı. Eski geri alma testi düğmenin etkinleşmesini bekleyecek şekilde düzeltildi. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07b3 — Tekrarlanan satırları sırala
- [x] Durum
- Bağımlılık: P2-T07b2
- Referans: `04 §6.1`, ADR 0150 ve ADR 0230
- Klavye odağı satırın yeni konumu DOM'a uygulanırken güncellenir.
- Dosyalar: engine tekrar çalışma durumu, renderer kart ve tablo denetimi, yönetim çevirileri, saf motor ve Chromium testleri
- İş: Elle yönetilen bir tekrar satırını kayıpsız taşı. Klavye odağını taşıma sonrasında satırda koru. 50 öğeli örneğin React render süresini ölç.
- Kabul kriterleri: Taşıma bağlı ve iç içe cevapları korur. Sınır, aynı konum ve dinamik tekrar değişiklik üretmez. Yeni sıra hem kart ve tabloda hem gönderim dizisinde doğrulanır. 50 öğeli etkileşimin React render süresi 16 ms sınırına sığar.
- Doğrulama: Yedi hedef test, SDK API raporu, üretim ve Vite kipinde sekiz Chromium/PostgreSQL koşusu ve `pnpm verify --maxWorkers=2` ile 1.552 test geçti. 50 satırlı kart ve tabloda kaydırma yeniden render tetiklemedi. Yanıt düzenleme ve sıralama için ilk üç örnek ısınmaya ayrıldığında sonraki dokuz React Profiler ölçümünün medyanı her iki görünümde 16 ms'nin altında kaldı. Tarayıcı denetimi satır ve giriş kimliğinin korunduğunu, odak dönüşünü ve başka alana bağlı açıklamanın güncellendiğini doğruladı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07b4 — Form başlığı ve ayırıcı
- [x] Durum
- Bağımlılık: P2-T06, P2-T07b1, P2-T08, P2-T09a
- Referans: `04 §7`, `06 §3.1, §8`, ADR 0231
- Dosyalar: core-display paketi, SDK içerik çizeri, renderer ve palet, kuruluş ve dağıtım kaydı, çeviriler ve tarayıcı senaryosu
- İş: Başlık ve ayırıcıyı paletten ekle. Başlık seviyesini ve metni düzenle. Aynı içeriği tasarım ve doldurma kipinde göster.
- Kabul kriterleri: Başlık seviyesi ve metin iki kipte aynıdır. Ayırıcı erişilebilir semantik taşır. İçerik anahtarsız kaydolur ve form denetiminden geçer. Standart Compose kurulumu eklentiyi yükler ve yeni kuruluşta etkinleştirir.
- Doğrulama: Dondurulmuş kurulum, SDK API raporu, core-display conformance, `pnpm verify --maxWorkers=2` ile 1.554 test ve `pnpm test:db --maxWorkers=2` ile 68 test geçti. On Chromium/PostgreSQL koşusu içinde başlık seviyesi, düz metin, Tailwind stilleri, Türkçe önizleme, 390 piksel görünüm ve yayın kilidi doğrulandı. Temiz Compose kurulum ve yeniden açılış denetimi geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07b5 — Paragraf ve vurgu kutusu
- [x] Durum
- Bağımlılık: P2-T07b4, P2-T10g
- Referans: `04 §7`, `05 §8–9`, `06 §3.1, §8`, ADR 0232
- Dosyalar: core-display içerik katkıları, SDK ve motor metin şablonu, katalog ve renderer, yönetim çevirileri ve tarayıcı senaryosu
- İş: Paragraf ve vurgu kutusunu palete ekle. Metni ve kutu tonunu düzenle. Paragrafın Markdown ve WFX parçalarını güvenli içerik olarak göster.
- Kabul kriterleri: Yalnız yazılmış biçim ve HTTP(S) bağlantısı uygulanır. İfade sonucu metin olarak görünür. Geçersiz ifade revizyon üretmez. İki öğe dil seçimini ve küçük ekranı destekler.
- Doğrulama: 52 hedef test, SDK API raporu, core-display conformance, `pnpm verify --maxWorkers=2` ile 1.560 test ve `pnpm test:db --maxWorkers=2` ile 68 test geçti. On Chromium/PostgreSQL koşusu içinde biçim, bağlantı, yazılan yanıtın düz metin olarak eklenmesi, geçersiz ifade, uyarı tonu, Türkçe önizleme ve yayın kilidi doğrulandı. Pano testi kopyalanan alanın başvurusunu yeniden bağladı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.
- Tarayıcı kapsamı: Uyarı tonu klavyeyle seçildikten sonra odağın ton seçicisine döndüğü ve taslak API’sinin uyarı tonu ile düzenlenen metni birlikte sakladığı doğrulanır. Chromium/PostgreSQL editör grubunun 24 senaryosu geçti.

### P2-T07b6 — Standart metin, sayı ve desen doğrulayıcıları
- [x] Durum
- Bağımlılık: P2-T07a, P2-T06
- Referans: `04 §6`, `05 §7, §9`, `06 §3.2`, ADR 0233
- Dosyalar: core-validators, SDK güvenli desen API'si, dağıtım ve kuruluş kaydı, testler
- İş: Standart uzunluk, sayısal sınır ve desen doğrulayıcılarını kur. Önizleme ve sunucu sonucunu gerçek PostgreSQL taslağında denetle.
- Kabul kriterleri: Uç değerler, Unicode sayım, geçersiz parametre ve desen denetimi sağlamdır. Önizleme gerçek doğrulama mesajını gösterir. Yayın kilidi kullanılan doğrulayıcıyı içerir ve yeni kuruluş katkıyı kullanabilir.
- Doğrulama: Dondurulmuş kurulum, üç birim testi, eklenti conformance, `pnpm verify --maxWorkers=2` ile 1.563 test ve `pnpm test:db --maxWorkers=2` ile 70 test geçti. On iki Chromium/PostgreSQL koşusu içinde yayın kilidi, desen denetimi, iki önizleme mesajı, koşula bağlı doğrulama ve başarılı test gönderimi doğrulandı. Temiz Compose kurulum ve yeniden açılış denetimi geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07b7 — Hesaplanan alanı formda göster
- [x] Durum
- Bağımlılık: P2-T07a, P2-T08, P2-T10j
- Referans: `04 §7`, `05 §9`, `06 §3.1`, ADR 0237
- Dosyalar: core-fields, SDK alan bileşeni sözleşmesi, builder-core varsayılan ifade ve kural planı, builder-react formül paneli, renderer yerleşimi, admin çevirileri, dağıtım kilidi ve tarayıcı senaryosu
- İş: Formül ile hesaplanan cevap alanı ekle. Metin, sayı, para veya gizli görünümünü ayarla.
- Kabul kriterleri: Formül alan başvurusuyla tasarımdan kaydedilir. Döngü değişiklik üretmez. Önizlemede cevap değişince hesaplanan değer güncellenir. Gizli görünüm alanı yerleşimden kaldırır ve değeri korur. Formül ve görünüm kayıtları geri alınabilir.
- Doğrulama: `pnpm verify --maxWorkers=2` ile 1.574 test, 72 gerçek PostgreSQL testi, SDK API raporu, core-fields conformance ve temiz Compose kurulum/yeniden başlatma testi geçti. Üretim ve Vite kipinde alan başvurusu, döngü reddi, geri alma/yineleme, anlık hesaplama, biçimlendirme ve yayımlama kilidi sınandı. Chromium gizli sonuç için tablo sütunu açılmadığını ve Türkçe para görünümünü doğruladı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07b8 — Dosya alanı ve yerel ek seçimi
- [x] Durum
- Bağımlılık: P2-T07a, P2-T08, P2-T09a, P2-T12a
- Referans: `04 §7`, `06 §8`, ADR 0238
- Dosyalar: core-fields dosya tipi, dosya kontrolü ve sözlük; builder-core seçenek metadatası, builder-react seçenek ve önizleme servisi; SDK FileRef şeması; admin çevirileri, dağıtım kilidi ve tarayıcı senaryosu
- İş: Dosya alanını tasarım ve salt okunur forma ekle. Önizleme için dosya seçme, bırakma, kaldırma ve limit denetimini gerçek akışla bağla.
- Kabul kriterleri: Yerel önizlemede sayı, boyut ve tür sınırları görünür. Yerel dosya geçici metadata olarak motoru geçer ve kaldırılabilir. İstemci önizlemesi dosya içeriğini yüklemez.
- Doğrulama: `pnpm verify --maxWorkers=2` ile 1.575 test, 74 gerçek PostgreSQL testi, SDK API raporu, core-fields conformance ve temiz Compose kurulum/yeniden başlatma testi geçti. Üretim ve Vite Chromium koşuları seçim, bırakma, limitleri, klavye odağını ve ağ isteği olmadan deneme gönderimini doğruladı. İlk Vite koşusunda kütüphanenin açılma beklemesi aşıldı. Soğuk başlangıç beklemesi güncellenince tam tekrar geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07b9 — Görsel alanı, kırpma ve yerel önizleme
- [x] Durum
- Bağımlılık: P2-T07b8, P2-T09a, P2-T12a
- Referans: §2.6, §2.9, `04 §7`, `06 §8`, ADR 0245
- Dosyalar: core-fields görsel şeması ve renderer, ortak dosya seçici, builder-core katalog metadatası, builder-react ayarlar ve yerel önizleme, SDK, çeviriler ve Chromium senaryosu
- İş: Görseli alan paletine ekle. Dosya sınırlarını, en uzun kenarı ve kırpma oranını ayarla. Yerel form akışında görsel seçme, kırpma, küçük resim ve kaldırmayı bağla.
- Kabul kriterleri: PNG, JPEG ve WebP sınırları görünür. Üretilen görsel ayarlanan oran ve piksel sınırına sığar. Kırpma klavyeyle düzenlenebilir ve iptal edilince cevap oluşmaz. Küçük resim sayfalar arası dönüşte görünür. 390 pikselde taşma ve görsel baytı gönderen HTTP isteği olmaz.
- Doğrulama: Üç birim testi ve dört üretim/Vite Chromium koşusu geçti. 300×180 PNG klavyeyle 60×60 kırpıldı ve seçili konumun pikseli doğrulandı. İptal, görsel türü, bozuk dosya, mobil boyut, sayfalar arası küçük resim, ağ isteği olmadan kaldırma ve taslak revizyonu sınandı. `pnpm verify --maxWorkers=2` ana çalıştırmasında 1.590 test, SDK API denetimi, core-fields conformance, temiz Compose kurulumu ve yeniden başlatma geçti. Tam PostgreSQL koşularında soğuk Vite ön yükleme ve ortam ağ kesintisi görüldü. Ağ değişiminde başlangıçta bir kez yeniden yükleme eklendi ve uzun çalışma alanı senaryosu 120 saniye sınırında hedefli geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07b10 — İmza alanı ve yerel çizim
- [x] Durum
- Bağımlılık: P2-T07b9, P2-T09a, P2-T12a
- Referans: §2.6, §2.9, `04 §7`, `06 §8`, ADR 0246
- Dosyalar: core-fields imza ve çizim yüzeyi, ortak küçük resim, builder-core renk kontrolü metadatası, builder-react seçenek paneli, yönetim çevirileri, testler
- İş: Çizilen imzayı düzenle, son izi geri al ve kaydet. Yapılandırma izin verirse ad yazma seçeneği sun. Kalem rengini ayarla ve yerel form akışında imzayı göster.
- Kabul kriterleri: İmza hassas alan olarak başlar. Hem çizim hem yazı PNG cevabı oluşturur. Çizim zorunluysa yazı seçeneği görünmez. Fare, dokunma ve klavye aynı çizim yüzeyini kullanır. Kaydedilmiş cevap değişiklik ve iptal arasında korunur. Sayfaya dönüldüğünde küçük resim görülür, imza ağı kullanmaz.
- Doğrulama: Dört üretim/Vite Chromium koşusu imza ve görüntü alanlarını sınadı. Yazılı imza, fare ve dokunma çizimi, klavyeyle çizim ve geri alma, mobil pencere, iptalde saklı cevabın korunması ve sayfalar arası küçük resim doğrulandı. `pnpm verify --maxWorkers=2` ana çalıştırmasında 1.591 test, core-fields conformance, SDK API denetimi ve 88 gerçek PostgreSQL testi geçti. PostgreSQL koşusu görsel regresyonlarını ve tam çalışma alanı senaryosunu kapsadı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07b11 — Çizim alanı ve düzenlenebilir tuval
- [x] Durum
- Bağımlılık: P2-T07b10, P2-T09a, P2-T12a
- Referans: §2.6, §2.9, `04 §7`, `06 §8`, ADR 0248
- Dosyalar: core-fields çizim şeması ve renderer, ortak çizim yüzeyi ve yerel yakalama, yönetim çevirileri, dağıtım kilidi ve testler
- İş: Çizim alanını ekle, tuval boyutlarını ayarla, çizgiyi geri al ve PNG yanıtını kaydet. Artalan başvurusu olduğunda oturumun erişebildiği görseli çizimin altında göster.
- Kabul kriterleri: Boyut değişiklikleri taslak geçmişini kullanır ve geçersiz değer saklanmaz. Fare, dokunma ve klavye aynı tuvali kullanır. Kaydedilen PNG ayarlanan boyutları taşır. Erişilebilir artalan çizime katılır. Ekran daraldığında tuval taşmaz, form akışında önceki sayfaya dönüşte kayıtlı küçük resim görünür.
- Doğrulama: İki doğrudan test ve altı üretim/Vite Chromium koşusu çizim, imza ve görsel akışlarını sınadı. Çizim boyutu, geçersiz ayar, geri alma, tuval temizliği, 390 piksel görünüm, küçük resim ve değişmeyen taslak revizyonu doğrulandı. Ayrı Chromium testi 800×400 PNG içinde hem artalan hem de çizgi pikselini okudu. `pnpm verify --maxWorkers=2` ana çalıştırmasında 1.596 test, SDK API denetimi, core-fields conformance ve 92 gerçek PostgreSQL testi geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07b12 — E-posta, tarih ve dosya doğrulayıcıları
- [x] Durum
- Bağımlılık: P2-T07b6, P2-T07b8, P2-T09g
- Referans: §2.6, `04 §6, §7`, `06 §3.2`, ADR 0247
- Dosyalar: core-validators parametre ve doğrulama tanımları, builder katalog ve tarih parametresi, çeviriler, dağıtım kilidi ve testler
- İş: E-posta alan adı, kapsayıcı tarih aralığı, dosya MIME türü ve dosya başına boyut kurallarını yerleşik doğrulayıcılara ekle.
- Kabul kriterleri: Alan adı karşılaştırması harf büyüklüğünü ayırmaz ve nokta sınırında alt alanı seçer. Tarih aralığı uçları kapsar ve ters sınır kaydolmaz. Tek dosya ve dosya listesi MIME ve boyutla doğrulanır. Düzenleyicide parametreler ayarlanır, gerçek önizleme sonucu ve eklenti yayın kilidi doğrulanır.
- Doğrulama: Üç birim testi ve iki üretim/Vite Chromium koşusu geçti. Nokta sınırı, izinli alt alan, artık gün, ters tarih aralığı, dosya tipi, tam bayt sınırı, dört hata ve düzeltme sonrası başarılı önizleme doğrulandı. Yayın kilidi core-validators 0.3.0 sürümünü içerdi. `pnpm verify --maxWorkers=2` ana çalıştırmasında 1.594 test, SDK API denetimi, core-validators conformance ve 90 gerçek PostgreSQL testi geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07b13 — Ülkeye göre adres alanı
- [x] Durum
- Bağımlılık: P2-T07a23, P2-T09a, P2-T12a
- Referans: §2.6, §2.9, `04 §7, §9`, `06 §3.1, §11`, ADR 0249
- Dosyalar: locale veri ayrıştırıcısı, SDK istemci ve sunucu kayıtları, core-fields adres tipi ve kontrolü, locale-en biçimleri, builder seçenek paneli, yayın kilidi ve testler
- İş: Etkin ülke biçimlerini yerel katkılardan oku. Sabit ülke veya izinli ülke listesi ayarla. Yerel alan adlarını, gerekli bileşenleri ve posta kodu biçimini önizlemede göster.
- Kabul kriterleri: Türkiye ve ABD düzenleri etkin katkıyı kullanır. Alan izin verilen ülke ve zorunlu bileşenleri motorla denetler. Ülke değişince önceki ülkeye ait ek bileşenler taşınmaz. Yayın kilidi kullanılan locale katkısını içerir. Mobil form ve klavye gezinmesi uygundur.
- Doğrulama: Dört hedef birim testi ve iki üretim/Vite Chromium koşusu geçti. Sabit ülke ve izin listesi, Türkiye bileşenleri, ABD ZIP+4, geçersiz posta kodu, ülke değişiminde temizlenen alanlar, 390 piksel görünüm ve locale-en yayın kilidi doğrulandı. İki ek Chromium koşusu etkin biçimi eksik seçim için alanın tanılama yolunu doğruladı. `pnpm verify --maxWorkers=2` ana çalıştırmasında 1.600 test, SDK API raporu, engine ESM gzip 24.774 B, iki eklenti conformance ve 94 gerçek PostgreSQL testi geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07b14 — WFX sonucuyla özel doğrulama
- [x] Durum
- Bağımlılık: P2-T09f, P2-T09g, P2-T07b12
- Referans: §2.6, `04 §6`, `05 §9`, `06 §3.2`, ADR 0250
- Dosyalar: core-validators ifade kuralı, katalog ve builder doğrulama dialogu, yönetim çevirileri, dağıtım kilidi ve testler
- İş: Cevabı bir WFX boolean ifadesiyle doğrula. Kullanıcıya doğrudan ifade düzenleyicisini ve hata mesajını göster.
- Kabul kriterleri: Boolean dışı ifade kaydolmaz. Geçerli ifade ve yerelleştirilmiş mesaj kaydolur. Önizlemede yeniden denetim güncel diğer cevapları kullanır. Mevcut doğrulama koşulu aynı doğrulayıcıda uygulanır ve kaldırılabilir.
- Doğrulama: Dört validator birim testi ve dört üretim/Vite Chromium koşusu geçti. Boolean dışı sonuç revizyon üretmedi. Form verisine göre geçerli, geçersiz ve koşul dışı durumlar, özel mesaj, kaldırma ve geri alma doğrulandı. Yayın kilidi core-validators 0.4.0 sürümünü içerdi. `pnpm verify --maxWorkers=2` ana çalıştırmasında 1.601 test, SDK API denetimi, core-validators conformance ve 96 gerçek PostgreSQL testi geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07b15 — Gizli cevap ve güvenilir kaynak ayarı
- [x] Durum
- Bağımlılık: P2-T07b7, P2-T09a, P2-T09i, P2-T12a
- Referans: §2.6, §2.9, `04 §7`, `05 §3`, `06 §3.1`, ADR 0251
- Dosyalar: core-fields gizli alan katkısı, SDK yönetilen formül sözleşmesi, builder seçenek ve mantık panelleri, motor bağlam tipi, çeviriler ve testler
- İş: Gizli cevap alanı ekle. İfade, bağlantı öndoldurması ve izinli URL parametresi kaynaklarını ayarla. Yönetilen kaynak değişince formülü aynı kayıtta üret.
- Kabul kriterleri: Alan tasarımda seçilir ve doldurma yerleşiminde yer kaplamaz. İfade sonucu diğer alanlarda kullanılabilir. Yönetilen kaynak her zaman güvenilir bağlantı bağlamından okunur. Katılımcı değeri motor hesabını değiştirmez. Kaynak ve formül birlikte geri alınır.
- Doğrulama: Dört hedef Node ve Chromium testi, 1.605 ana doğrulama testi, 98 PostgreSQL testi, SDK API raporu ve eklenti conformance geçti. Yerel imajın temiz kurulumu ve yeniden açılışı denetlendi. Engine ESM gzip 24.783 B. Doğrulamada Codeshine ve Strkit, temiz Compose kurulumunda Strkit için geçici yayın yaşı istisnası kullanıldı.

### P2-T07b16 — Tekrarlanan cevaplarda benzersizlik
- [x] Durum
- Bağımlılık: P2-T07b3, P2-T09e, P2-T07b12
- Referans: §2.6, `04 §6.1`, `06 §3.2`, ADR 0252
- Dosyalar: engine tekrar doğrulama bağlamı, SDK kural kapsamı, core-validators katkısı, builder ve yayın denetimi, çeviriler ve testler
- İş: Aynı grubun etkin, görünür ve etkinleştirilmiş kardeş satırlarındaki alan değerini karşılaştır. Düzenleyicide yalnız uygun alan ve kapsamda kuralı sun.
- Kabul kriterleri: Yalnız aynı tekrar örneğinin satırları karşılaştırılır. Kaldırılan veya görünmeyen cevaplar eşleşme oluşturmaz. Büyük küçük harf duyarlılığı seçilebilir. Kural tekrar dışına taşıdığında yayın denetimi ilgili alanı gösterir. İlk tıklama, odak kaybında yeni hata gösterildiğinde de test gönderimini çalıştırır.
- Doğrulama: İç içe tekrar örnekleri, gizli değerler ve harf duyarlılığı Node ile Chromium’da doğrulandı. Üretim ve Vite PostgreSQL senaryolarında iki satırın hatası ilk tıklamada görünür oldu, tekrar kapsamı dışında yayın denetimi alan yolunu döndürdü. `pnpm verify --maxWorkers=2` ile 1.608 test, `pnpm test:db --maxWorkers=2` ile 100 test, SDK API raporu, core-validators conformance ve temiz Compose smoke geçti. Engine ESM gzip 24.894 B. Yerel denetim Strkit için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T07b17 — Form içi görsel bloğu
- [x] Durum
- Bağımlılık: P2-T07b4, P2-T07b9, P2-T09a, P2-T09f
- Referans: `04 §7`, `06 §8`, ADR 0253
- Dosyalar: `plugins/core-display`, ortak görsel önizlemesi, SDK, renderer, inspector çevirileri, dağıtım ve testler
- İş: Cevap üretmeyen görsel bloğunu palete ve renderer'a ekle. Dosya kimliği, alternatif metin ve hizayı düzenle. Host desteklediğinde yerel görseli göster. Özel dosya seçimi ve uzaktan çözümlemeyi P3-T05'e bağla.
- Kabul kriterleri: Yerleşim seçenekleri ve çok dilli alternatif metin saklanır. Geçersiz kimlik kaydedilmez. Yerel resim gerçek pikselleriyle oranını korur. Aynı alan tasarımda, önizlemede ve yayında cevap anahtarı üretmez.
- Doğrulama: Chromium 120×60 görselde gerçek pikseli, oranı ve erişilebilir çeviriyi doğruladı. Gerçek düzenleyicinin iki kipi geçersiz kimliği, hizayı, alt metni ve yayın kilidini sınadı. `pnpm verify --maxWorkers=2` 1.609 test, `pnpm test:db --maxWorkers=2` 102 test, SDK API raporu, core-display ve core-fields conformance ile temiz Compose smoke geçti. Yerel denetim Strkit için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08 — Builder iskeleti, palet, outline, canvas DnD
- [x] Durum
- Bağımlılık: P2-T08a, P2-T08ab, P2-T08ac, P2-T08ad, P2-T08ae, P2-T08af, P2-T08ag, P2-T08ah, P2-T08ai, P2-T08aj, P2-T08ak, P2-T08al, P2-T08am, P2-T08an, P2-T08ao, P2-T08ap, P2-T08aq, P2-T08ar, P2-T08as, P2-T08at, P2-T07a
- Referans: §2.6
- Dosyalar: `packages/builder-react/src/{builder,toolbar,palette,outline,page-strip,canvas,dnd/*,shortcuts}.tsx`, `apps/admin/src/pages/forms/builder.tsx`
- İş: üç panelli yerleşim, palet (gruplu, aranabilir, eklenti `palette.add`), outline ağacı, sayfa şeridi, dragkit entegrasyonu (tüm bırakma senaryoları + klavye), span yeniden boyutlandırma, çoklu seçim, kısayollar, presence göstergeleri.
- Kabul kriterleri: E2E: paletten 10 alan ekle, section'a taşı, sayfa değiştir, span değiştir, undo ×5, redo ×2 — sonuç şeması beklenenle aynı.
- Doğrulama: P2-T08at üretim ve Vite PostgreSQL senaryolarında tam yerleşim geçmişini doğruladı.

### P2-T08a — Görsel düzenleyicinin ilk kullanılabilir akışı
- [x] Durum
- Bağımlılık: P2-T08aa, P2-T05, P2-T07a1, P2-T18c
- Referans: §2.5, §2.6, `06 §8`, `07 §3, §4.4`, ADR 0156
- Dosyalar: `packages/builder-react/*`, `packages/builder-core/src/client/palette.ts` ve dışa aktarımlar, `packages/renderer/src/{design/engine,runtime-registry,index}.ts`, `apps/admin/src/pages/forms/*`, yönetim yönlendirmesi, SDK, `packages/postgres/src/builder-editor.integration.test.ts`, çalışma alanı bağımlılıkları ve DB test komutu
- İş: Form ayrıntısından form taslağını aç. Etkin alanlardan palet oluştur. Sayfayı seç, alan ekle ve adını değiştir. Store'un geri alma, yineleme, kayıt durumu ve çevrimiçi üyelik bilgilerini göster.
- Kabul kriterleri: Düzenleme yetkili kullanıcı boş forma kısa ve uzun metin ekler. Alan etiketi kayıt sonrası yeniden açıldığında görünür. Salt okunur kullanıcı taslağı görür. Düzenleyici masaüstü ve 390 piksel mobilde klavyeyle kullanılabilir.
- Doğrulama: Gerçek PostgreSQL ve Chromium'da çalışma alanı kapsamlı düzenleyici girişi, klavyeyle alan ekleme, etiket kaydı, geri alma/yineleme ve salt okunur erişim doğrulandı. 390 pikselde yatay taşma oluşmadı. `pnpm verify --maxWorkers=2` 1.417 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08aa — Düzenleyici belgesinde alan eklentilerini hazırla
- [x] Durum
- Bağımlılık: P2-T07a1
- Referans: §2.6, `06 §8`, `07 §3`, ADR 0156
- Dosyalar: `apps/server/src/http/{admin-spa,import-map}.ts` ve testleri, `apps/server/src/core-packages.ts`, `deploy/{package,wrongform.plugins.lock}.json`, `deploy/smoke.sh`, `pnpm-lock.yaml`
- İş: Düzenleyici belgesine yetkili tenant'ın runtime modüllerini ekle. Standart dağıtımda alan eklentisini paketle.
- Kabul kriterleri: Tenant oturumlu tarayıcı aynı React ile iki giriş türünü yükler. Anonim veya farklı tenant belgesi runtime modülü içermez. Üretim imajındaki eklenti kurulur.
- Doğrulama: Chromium iki modülü aynı React ile yükledi. Anonim ve farklı tenant belgelerinin kapsamı sınandı. Üretim Docker smoke testi `core-fields` kurulumunu ve yeniden başlatmayı doğruladı. `pnpm verify --maxWorkers=2` 1.415 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08ab — Yeni kuruluşun alan paletini hazırla
- [x] Durum
- Bağımlılık: P2-T08a, P2-T08aa
- Referans: §2.6, `07 §4.3`, ADR 0157
- Dosyalar: `apps/server/src/services/tenancy/platform-provisioning.ts`, `packages/postgres/src/platform-tenancy.integration.test.ts`
- İş: Standart kurulu alan paketini yeni kuruluşun mevcut eklenti tercihlerinde etkinleştir.
- Kabul kriterleri: Kurulu standart paket ilk oluşturma işlemiyle beraber etkinleşir. Kurulu paket yoksa kuruluş oluşturulur. Eşzamanlı tekrar tek tercih kaydeder. Provisioning geri alındığında tercih de geri alınır.
- Doğrulama: Gerçek PostgreSQL ve platform API'sinde eşzamanlı tekrar, rollback ve pasif kurulum sınandı. Düzenleyici Chromium testi ve `pnpm verify --maxWorkers=2` (1.417 test) geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08ac — Geliştirme sunucusunda gerçek alan modülleri
- [x] Durum
- Bağımlılık: P2-T08a, P2-T08aa
- Referans: §2.6, `01 §7`, ADR 0158
- Dosyalar: `apps/admin/vite.config.ts` ve geliştirme modülü, `apps/admin/src/pages/forms/builder-modules.ts`, `packages/postgres/src/builder-editor.integration.test.ts`
- İş: Vite geliştirme sayfasında yetkili API belgesinden alan modüllerini çöz. Modülleri Vite bağımlılık grafiğine al ve geliştirme proxy'sinden WebSocket'i bağla.
- Kabul kriterleri: Vite HTML'iyle açılan uygulama standart alan paketiyle aynı React kopyasını kullanır. Alan ekleme WebSocket makbuzu alır ve yeniden açınca kayıtlı alan görünür.
- Doğrulama: Chromium, üretim ve Vite dağıtımlarında gerçek PostgreSQL ile düzenleyiciyi açtı. İki ortamda WebSocket katılımı, makbuz, yeniden açma ve salt okunur erişim doğrulandı. Masaüstü ve 390 piksel mobil görünüm incelendi. `pnpm verify --maxWorkers=2` (1.417 test) geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08ad — Tasarım, önizleme ve mobil çalışma alanı
- [x] Durum
- Bağımlılık: P2-T08a, P2-T08ac
- Referans: §2.6, §2.9, `07 §3`, ADR 0161
- Dosyalar: `packages/builder-react/src/*`, builder-core palet yardımcıları, renderer seçim çerçevesi, yönetim çevirileri ve Chromium entegrasyon testi
- İş: Tasarım ve önizlemeyi aynı çalışma alanına al. Alan kartını doğrudan seçilebilir yap. Ana alan ayarlarını ve sayfa eklemeyi taslağa bağla. Mobilde tuvali ve erişilebilir dialogları kullan.
- Kabul kriterleri: Masaüstünde kartla alan seçilir, ayarlar kaydolur ve ikinci sayfa açılır. Önizleme değeri taslak revizyonunu değiştirmez. Telefonda palet ve alan ayarları klavye ile açılıp kapanır. Üretim ve Vite akışları gerçek PostgreSQL'e kaydeder.
- Doğrulama: Üretim ve Vite Chromium senaryoları kart seçimini, ayarları, ikinci sayfayı, deneme verisinin sıfırlanmasını ve mobil dialog odağını sınadı. `pnpm verify --maxWorkers=2` (1.421 test) geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08ae — Tuvalde sayfa içi alan sıralama
- [x] Durum
- Bağımlılık: P2-T05, P2-T08ad
- Referans: §2.4, §2.6, `02 §8`, ADR 0006, ADR 0163
- Dosyalar: builder-react tuvali ve bağımlılıkları, renderer tasarım çerçevesi, UI ikonları, yönetim çevirileri, Chromium düzenleyici senaryosu
- İş: Alan kartına sürükleme düğmesi ekle. DragKit hedefini vurgula, bırakmayı taslak işlemine bağla, odağı taşınan kartta tut.
- Kabul kriterleri: İşaretçi ve klavye ile bırakma kaydolur. Escape ve hedef olmadan bırakma revizyon üretmez. Geri alma ve sayfayı yeniden açma doğru sırayı gösterir. Salt okunur taslak ve önizleme taşıma düğmesi sunmaz.
- Doğrulama: Üretim ve Vite Chromium senaryoları iki bırakma türünü, iptalde PostgreSQL revizyonunun aynılığını, odak, geri alma ve sayfayı yeniden açmayı sınadı. `pnpm verify --maxWorkers=2` 1.421 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08af — Ayarlardan alan çoğaltma ve kaldırma
- [x] Durum
- Bağımlılık: P2-T05, P2-T08ad
- Referans: §2.1, §2.5, §2.6, `04 §9, §11`, ADR 0142, ADR 0164
- Dosyalar: builder-core store ve pano testleri, builder-react ayarlar paneli, yönetim çevirileri, Chromium düzenleyici senaryosu
- İş: Ayarlara Radix eylem menüsü koy. Mevcut pano işlemleriyle çoğalt, taslakta mevcut kaldırma işlemini kullan ve klavyeden çalıştır.
- Kabul kriterleri: Kopya aynı ebeveynde kaynak sonrasında yeni kimlik ve data key alır. Kopya seçilir. Kaldırma ile geri alma gerçek taslakta kalıcıdır. Radix menüsü mobil ayar dialogunda klavyeyle çalışır. Delete, metin kutusu içinde alanı kaldırmaz.
- Doğrulama: Pano birim testleri ve iki gerçek Chromium senaryosu geçti. Mobil ayar menüsünde kaldırmadan sonra odak kapatma düğmesine döndü. `pnpm verify --maxWorkers=2` 1.423 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08ag — Uzun etiketli taslak işlemleri
- [x] Durum
- Bağımlılık: P2-T05, P2-T08ae, P2-T08af
- Referans: §2.5, `07 §4.4`, ADR 0166
- Dosyalar: builder-core taslak protokolü ve store, store ve Chromium kabul testleri
- İş: İşlem etiketlerini ortak protokol sınırında oluştur. Alan verisini özgün haliyle taşı.
- Kabul kriterleri: Uzun ve emoji içeren işlem etiketi geçerli protokol üretir. Azami uzunluktaki alan adıyla taşıma kaydolur.
- Doğrulama: Store ve üretim/Vite Chromium senaryoları dahil 16 hedef test geçti. `pnpm verify --maxWorkers=2` 1.425 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08ah — Paletten tuvale sürükleyerek ekleme
- [x] Durum
- Bağımlılık: P2-T08ae, P2-T08ag
- Referans: §2.6, `02 §8`, ADR 0006, ADR 0167
- Dosyalar: builder-react tuval ve alan paleti, yönetim çevirileri, Chromium düzenleyici senaryosu
- İş: Palet ve tuvali aynı DragKit bağlamına al. Tuvale veya bir kök kart öncesine bırakmayı taslak işlemine bağla.
- Kabul kriterleri: Boş tuvale klavyeyle ve kart önüne işaretçiyle alan eklenir. İptal revizyon üretmez. Tıklayarak ekleme, sıralama ve geri alma korunur. Mobil palet dokunarak ekler, salt okunur taslak ekleme tutamacı sunmaz.
- Doğrulama: Üretim ve Vite Chromium senaryoları iki bırakma türünü, iptalde revizyonun aynılığını ve geri almayı gerçek PostgreSQL'de sınadı. `pnpm verify --maxWorkers=2` 1.430 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08ai — Tarayıcıda alan kopyalama ve yapıştırma
- [x] Durum
- Bağımlılık: P2-T05ca, P2-T08af
- Referans: §2.5, §2.6, ADR 0142, ADR 0173
- Dosyalar: builder-core store ve pano testleri, builder-react kısayolları, yönetim çevirileri, Chromium senaryosu
- İş: Pano olaylarını mevcut fragment işlemlerine bağla. Yapıştırılan alanları seç ve taslak geçmişinde etiketle.
- Kabul kriterleri: Pano iki veri biçimi taşır. Yapıştırma yeni kimlikler verir ve tek revizyonla kaydolur. Metin denetiminde doğal davranış sürer. Yapıştırma geri alınır.

### P2-T08aj — Sayfa başlığı ve açıklaması
- [x] Durum
- Bağımlılık: P2-T08ad, P2-T08ah
- Referans: §2.6, `04 §5`, ADR 0174
- Dosyalar: builder-react sayfa şeridi ve dialog, yönetim çevirileri, Chromium düzenleyici senaryosu
- İş: Etkin sayfanın ayarlarını aç. İki metni mevcut sayfa işlemleriyle kaydet ve sayfa şeridinde kayıtlı başlığı kullan.
- Kabul kriterleri: Başlık ve açıklama tasarım ve önizlemede görünür. İkisi birlikte geri alınır. Başlık kaldırıldığında sayfa numarası gösterilir. Salt okunur kullanıcı ayarları düzenleyemez.
- Doğrulama: Üretim ve Vite Chromium senaryoları iki ayarın tek adımda geri alınmasını, temizlemeyi ve odağı gerçek PostgreSQL ile sınadı. `pnpm verify --maxWorkers=2` 1.438 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08ak — Sayfa şeridinde sıralama
- [x] Durum
- Bağımlılık: P2-T08ae, P2-T08aj
- Referans: §2.6, `04 §5`, `02 §8`, ADR 0006, ADR 0176
- Dosyalar: builder-react sayfa şeridi ve DragKit bağlamı, yönetim çevirileri, Chromium düzenleyici senaryosu
- İş: Sayfa şeridinde tutamaçları ve hedef vurgusunu etkinleştir. Hedefin güncel sırasına tek sayfa işlemi uygula.
- Kabul kriterleri: Klavye ve işaretçi sıralamayı kaydeder. Escape revizyon oluşturmaz. Etkin sayfa, içerik ve odak korunur. İşlem geri alınır. Önizleme ve salt okunur görünümde tutamaç gösterilmez.
- Doğrulama: Üretim ve Vite Chromium senaryoları iki giriş biçimini, iptali, odak ve seçim korunumunu ve geri almayı gerçek PostgreSQL'de doğruladı. `pnpm verify --maxWorkers=2` 1.438 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08al — Gruplu ve klavyeyle aranabilir alan paleti
- [x] Durum
- Bağımlılık: P2-T08ah, P2-T08ak
- Referans: §2.6, `06 §3.1`, ADR 0178
- Dosyalar: builder-core katalog alanı, builder-react alan paleti ve kısayollar, yönetim çevirileri, Chromium düzenleyici senaryosu
- İş: Katalog kategorilerini palete taşı. Gruplar, görünen adlar ve kısa tip kimliğiyle arama sağla. Tasarımda klavyeyle arama kutusuna eriş.
- Kabul kriterleri: Etkin alanlar varsayılan gruplarda görünür, arama sonuçları doğru grupta kalır. Klavyeyle arama form yapısı açıkken ve dar ekranda çalışır. Mevcut alan ekleme ve sürükleme davranışı korunur.
- Doğrulama: Beş hedef test geçti. Üretim ve Vite Chromium senaryoları iki genişlikte arama odağını, tip kimliği ve grup aramasını, metin girişinde doğal klavye davranışını ve mevcut bırakma akışlarını doğruladı. `pnpm verify --maxWorkers=2` 1.438 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08am — Tuvalde alan genişliği
- [x] Durum
- Bağımlılık: P2-T06a, P2-T08ae, P2-T08al
- Referans: §2.6, `04 §6`, `06 §8`, ADR 0183
- Dosyalar: renderer tasarım ızgarası, builder-react genişlik tutamacı ve yerleşim kaydı, yönetim çevirileri, Chromium senaryosu
- İş: Seçili kök kartın 1–12 kolon genişliğini doğrudan tuvalde ayarla. İşaretçide yerel önizlemeyi tamamlanınca tek taslak işlemine bağla.
- Kabul kriterleri: Klavyeyle genişlik ayarlanır. İşaretçi bırakılana kadar revizyon değişmez. Bırakma ve geri alma yeni genişliği kaydeder. Escape iptal eder. Dar ızgara, önizleme ve salt okunur görünüm tutamacı sunmaz.
- Doğrulama: Üretim ve Vite Chromium koşuları tuvalde genişlik değişimini, bırakmaya kadar sabit PostgreSQL revizyonunu, Escape ile iptali, geri almayı ve dar ızgarayı sınadı. `pnpm verify --maxWorkers=2` 1.458 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08an — Alanı sayfa şeridine taşı
- [x] Durum
- Bağımlılık: P2-T08ae, P2-T08ak
- Referans: §2.6, `04 §5, §6`, `02 §8`, ADR 0006, ADR 0184
- Dosyalar: builder-react sayfa şeridi, tuval DragKit bağlamı ve taslak kaydı, Chromium senaryosu
- İş: Kök alanı sayfa şeridindeki başka sayfaya taşınabilir yap. Hedef sayfayı aç ve odağı taşı.
- Kabul kriterleri: İşaretçi ve klavye aynı işlemle taşır. Kimlik ve yerleşim korunur. Geri alma alanı eski sayfaya döndürür. Boş sayfa bırakma hedefidir.
- Doğrulama: Üretim ve Vite Chromium koşuları boş sayfaya iki giriş biçimiyle bırakmayı, kart kimliğini, odağı, tek PostgreSQL revizyonunu ve geri almayı sınadı. `pnpm verify --maxWorkers=2` 1.458 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08ao — Odak değişiminde alan metnini kaydet
- [x] Durum
- Bağımlılık: P2-T08ad, P2-T08af
- Referans: §2.6, `04 §8`, ADR 0185
- Dosyalar: builder-react alan metin ayarları ve Chromium düzenleyici senaryosu
- İş: Etiket ve yer tutucu formunu odak çıkışında mevcut tek işlemle kaydet. Form içi odak, Enter ve uygulama düğmesinin davranışını koru.
- Kabul kriterleri: Etiket ve yer tutucu arasında gezinmek yazım yapmaz. Başka karta geçerken geçerli metinler kaydolur. Boş etiket kaydolmaz. Düzenlenmemiş metinlere dokunulmaz.
- Doğrulama: Üretim ve Vite Chromium koşuları iki metin alanı arasında yazım olmadığını, sonraki karta geçişte metinlerin birlikte kaydolduğunu ve sonraki alan eklemesinin ayrı geri alındığını doğruladı. `pnpm verify --maxWorkers=2` 1.458 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08ap — Uzun formlarda erişilebilir yan paneller
- [x] Durum
- Bağımlılık: P2-T08ad, P2-T08al, P2-T08ao
- Referans: §2.6, ADR 0190
- Dosyalar: builder-react çalışma alanı ve stil dosyası, Chromium düzenleyici senaryosu
- İş: Masaüstü panellerini doğal üst çubuk yüksekliğine göre sabitle. Palet ve ayarların kendi kaydırmasını ver. Ana hattan seçilen kartı tuvalde göster.
- Kabul kriterleri: Uzun bir sayfada kaydırırken palet ve ayarlar ekranda kalır. Panel kaydırması tuvali değiştirmez. Ana hat seçimi alanı üst çubuğa takılmadan görünür yapar. Mobil dialoglar açılır ve odağı geri verir.
- Doğrulama: Üretim ve Vite Chromium koşuları iki panelin konumunu, bağımsız kaydırmayı, ana hat odağını ve 390 px dialoglarını sınadı. `pnpm verify --maxWorkers=2` 1.465 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.
- Tarayıcı provası panel kaydırmasından hemen önce ve sonra belge konumunu aynı tarayıcı çağrısında ölçer. Pencere yüksekliği değiştikten sonra önce belge kaydırması ve sabit panel konumu doğrulanır. Üretim ve Vite düzenleyici provaları geçti.

### P2-T08aq — Tarayıcı eklenti paketlerini yayın için küçült
- [x] Durum
- Bağımlılık: P2-T08aa, P2-T08ac, P2-T07a21
- Referans: `06 §1`, `01 §7`, ADR 0220
- Dosyalar: wrongform-plugin derleme komutu ve izleyicisi, paket doğrulama testleri, düzenleyici düzenli menü odağı ve SDK spec'i
- İş: Üretim bağımlılık koşullarıyla istemci girişlerini küçült. Dosya izleyicisine geliştirme çıktısı ver. Alan eklentisinin aktarım boyutunu ölç.
- Kabul kriterleri: Yayımlanan istemci çıktısı küçülür. Geliştirme çıktısında geliştirme kodu kalır. Sunucu girişinin baytları korunur. İki kipte manifest denetimi ve gerçek form düzenleyicisi çalışır.
- Doğrulama: Altı komut ve paket testi, iki kipte eklenti conformance, iki üretim paketi ve bir geliştirme paketi Chromium senaryosu geçti. Referans menüsünde alan vurgusu Radix odağını izler. `pnpm verify --maxWorkers=2` ile 1.513 test geçti. Canlı imajda biçimli metni içeren runtime 1.647.842 bayttan 462.430 bayta, gzip ile 351.939 bayttan 152.002 bayta indi. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08ar — Tuvalde bölüm içine ve dışına taşı
- [x] Durum
- Bağımlılık: P2-T07b1, P2-T08ae, P2-T08ah, P2-T08an
- Referans: §2.6, `04 §6`, ADR 0226
- Dosyalar: builder-core yerleşim hesabı, builder-react tuval ve bölüm hedefi, renderer tasarım konumu, çeviriler ve Chromium senaryosu
- İş: Palet öğesini ve mevcut kartı hedef bölümün içine bırak. Bölüm içindeki kartı yeniden sırala veya sayfa köküne taşı.
- Kabul kriterleri: İşaretçi ve klavye hedefi gösterir. Bırakma tek işlem üretir. Bölüm değişiminde alan kimliği ve odağı korunur. İptal, geçersiz hedef ve döngü revizyon üretmez. Tek adımda geri alma önceki yerleşimi geri getirir.
- Doğrulama: Altı yerleşim testi, üretim ve Vite kipinde dört Chromium/PostgreSQL koşusu ve `pnpm verify --maxWorkers=2` ile 1.537 test geçti. Tarayıcı senaryosu paletten bölüme eklemeyi, kartın iki yönlü ebeveyn değişimini, klavyeyle sıralamayı, iptali, odak dönüşünü ve adım adım geri almayı doğruladı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08as — Anahattan alan taşıma
- [x] Durum
- Bağımlılık: P2-T08al, P2-T08ap, P2-T08ar
- Referans: §2.6, ADR 0227
- Dosyalar: builder-core kardeş sıralama hesabı, builder-react anahattı ve ortak DragKit hedefleri, stiller, çeviriler ve Chromium senaryosu
- İş: Anahat içinde bölümlere veya sayfa köküne alan taşı. Tuval ve anahatta seçili tek alanı kısayolla sırala.
- Kabul kriterleri: Anahat semantik olarak bölüm ağacını gösterir. İşaretçi ve klavye aynı yerleşim hesabını kullanır. Alan kimliği, seçim ve odak korunur. Başarılı hareket bir revizyon, kenar ve iptal sıfır revizyon üretir. Tuval, anahat ve kayıtlı şema geri alma sonrasında aynı sırayı gösterir.
- Doğrulama: Sekiz yerleşim testi, üretim ve Vite kipinde dört Chromium/PostgreSQL koşusu ve `pnpm verify --maxWorkers=2` ile 1.539 test geçti. Anahatta bölüm içine işaretçiyle, sayfa köküne klavyeyle taşıma, kısayolla sıralama, kenar ve iptal, odak ve geri alma doğrulandı. Tuvalde Alt ile sıralama alan genişliğini değiştirmedi. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08at — Seçili alanları bölüme al
- [x] Durum
- Bağımlılık: P2-T07b1, P2-T08as
- Referans: §2.6, `04 §6`, ADR 0228
- Dosyalar: builder-core bölümleme hesabı, builder-react seçim ve araç çubuğu, yönetim çevirileri, Chromium senaryosu
- İş: Form yapısı panelinden çoklu seçim yap. Seçilen alanları ortak ebeveynlerinde yeni bölüme al. Tam yerleşim ve geçmiş senaryosunu gerçek düzenleyicide doğrula.
- Kabul kriterleri: Bölüm ve çocuklarının sırası şemayla eşleşir. Alan ve cevap anahtarları korunur. Birden çok ebeveyn içeren seçim değişiklik üretmez. On alan, bölüm, sayfa ve genişlik değişimi ile beş geri alıp iki yineleme Chromium'da doğrulanır.
- Doğrulama: 10 hedef test, üretim ve Vite kipinde altı Chromium/PostgreSQL koşusu ve `pnpm verify --maxWorkers=2` ile 1.541 test geçti. On alanlı senaryoda beş geri alma ilk şemayı geri getirdi. İki yineleme bölüm ve genişliğini aynı kimliklerle geri getirdi ve yeniden yüklemede korudu. 390 piksel görünümde araç çubuğundan gruplama taşma olmadan çalıştı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T08au — Düzenleyici yükleme hatasından kurtarma
- [x] Durum
- Bağımlılık: P2-T08, P2-T14c
- Referans: §2.6, ADR 0279
- Dosyalar: Yönetim düzenleyici rotası, yerelleştirme, üretim Chromium senaryosu
- İş: Düzenleyici kodu veya eklenti modülü yüklenemediğinde kullanıcıya form ayrıntıları ve yeniden açma eylemlerini ver.
- Kabul kriterleri: Oturumu açık kullanıcı giriş bağlantısından alan modülleriyle editöre döner. Yükleme hatası boş sayfa oluşturmaz. Dosya geri geldiğinde yeniden açma güncel taslağı getirir.
- Doğrulama: Üretim Chromium oturumu açık giriş bağlantısı, editör ve eklenti paketi yükleme hataları, yeniden açma ve PostgreSQL taslak revizyonunu doğruladı. `pnpm verify --maxWorkers=2` ile 1.650 test ve SDK API denetimi geçti.

### P2-T08au1 — Düzenleyici açılırken çalışma alanını göster
- [x] Durum
- Bağımlılık: P2-T08au
- Referans: §2.6, ADR 0685
- Dosyalar: Yönetim düzenleyici rotası, yerelleştirme, üretim Chromium senaryosu
- Kabul kriterleri: Geciken düzenleyici paketi ve alan eklentisi aynı açılış görünümünü gösterir. Form ayrıntıları erişilebilir kalır. 390 pikselde yatay taşma oluşmaz. Yükleme bitince taslak ve alan paleti açılır.
- Doğrulama: Üretim Chromium ve PostgreSQL senaryosu iki ayrı gecikmeyi, 390 piksel görünümü ve kurtarmayı doğruladı. Temiz Docker kurulumunda Türkçe mobil ve İngilizce masaüstü taslak açıldı. `pnpm verify --maxWorkers=2` ile 2.475 genel test ve altı süre testi geçti.

### P2-T08au2 — Yanıt vermeyen düzenleyici açılışını sonlandır
- [x] Durum
- Bağımlılık: P2-T08au1, P2-T08av
- Referans: §2.6, ADR 0279, ADR 0685, ADR 1601
- Dosyalar: yönetim editörü, önizleme açılışı ve paketlenmiş Chromium senaryosu
- Kabul kriterleri: Paket, eklenti veya taslak isteği 15 saniye içinde tamamlanmazsa ilgili hata ve form ayrıntıları bağlantısı görünür. Sonradan gelen yanıt durumu değiştirmez. Yeniden açma kayıtlı taslağı yükler ve taslağa yazmaz.
- Doğrulama: İki üretim Chromium ve PostgreSQL senaryosu geçti. Askıda kalan editör paketi, eklenti, taslak ve tam önizleme paketi kurtarma ekranını açtı. Gecikmeli editör paketi tamamlandığında ekran değişmedi. Yeniden açma kayıtlı taslağı ve tam önizlemeyi getirdi. Taslak revizyonu aynı kaldı.

### P2-T08au3 — Betikli önizleme ve yanıt düzenleyicisi açılışını sınırla

- [x] Durum
- Bağımlılık: P2-T08au2
- Referans: §2.6, ADR 0914, ADR 1601, ADR 1613
- Dosyalar: tam önizleme, yönetim yanıt düzenleyicisi, açılış kurtarması ve Chromium testleri
- Kabul kriterleri: Betik kaynakları ve WebAssembly hazırlığı ayrı ayrı 15 saniyede tamamlanmazsa ilgili kurtarma eylemi görünür. Yanıt düzenleyicisindeki bağlam ve eklenti yüklemeleri aynı sınıra tabidir. Geç gelen cevap açılışı devam ettirmez. Yeniden deneme doğru taslak veya yayımla çalışır ve başlangıç sırasında kayıt değişmez.
- Doğrulama: Düzeltme öncesinde tam önizleme ve yanıt düzenleyicisi bekleyen betik isteğinde kurtarma göstermedi. Üretim Chromium provasında betik kaynağı ve WebAssembly ayrı ayrı bekletildi. Süre sonunda kurtarma gösterildi, geç yanıt ekranı değiştirmedi ve yeniden deneme doğru taslak ile kayıtlı yanıtı açtı. PostgreSQL taslak revizyonu ve yanıt değeri korundu. Üretim ve Vite kiplerinde beş hedefli senaryo geçti.

### P2-T08av — Her editör girişinde çalışma zamanı haritası
- [x] Durum
- Bağımlılık: P2-T08au
- Referans: §2.6, ADR 0283
- Dosyalar: Yönetim editör açılışı, eklenti haritası, Chromium senaryosu ve yerelleştirme
- İş: Çalışma zamanı haritasını açılan formun adresinden al. Yükleme hatasının ilgili parçasını anlaşılır biçimde göster.
- Kabul kriterleri: Form ayrıntıları belgesi içinden yönlendirilse de alan eklentileri görünür. Çalışma zamanı dosyası hatası, uygulama paketi hatasından ayırt edilir.
- Doğrulama: Üretim ve Vite PostgreSQL/Chromium koşuları geçti. Ayrıntı belgesinden geçiş, ağ hataları ve yeniden açma sınandı. `pnpm verify --maxWorkers=2` ile 1.658 test ve SDK API denetimi geçti. Canlı yerel kurulumda iki form Chrome 158 ile tekrar açıldı.

### P2-T08aw — Radix menü stillerini CSP ile bağla
- [x] Durum
- Bağımlılık: P2-T08av, P2-T16d3
- Referans: §2.6, `02 §7`, ADR 0074, ADR 0287
- Dosyalar: Yönetim başlangıcı, UI seçimi, kilit dosyası ve üretim Chromium senaryosu
- İş: Seçim ve kaydırma stillerini mevcut HTML belgesinin nonce’u ile oluştur.
- Kabul kriterleri: Derlenmiş ve sunucudan gelen AI ayarlarında seçim klavyeyle açılır, stiller uygulanır ve CSP uyarısı oluşmaz.
- Doğrulama: Düzeltmeden önce Chromium iki stil ihlali yakaladı. Üretim PostgreSQL/Chromium koşusu klavye seçimini, bağlantı ve kayıt akışını CSP ihlali olmadan tamamladı. `pnpm verify --maxWorkers=2` ile 1.661 test ve SDK API denetimi geçti.


### P2-T08ax — Tarayıcıda yönetim sekmesi simgesi
- [x] Durum
- Bağımlılık: P2-T08aw
- Referans: `01 §7`, ADR 0074, ADR 0297
- Dosyalar: Yönetim HTML girişi, simge varlığı, Chromium paketleme smoke testi
- İş: Yönetim belgesine WrongForm simgesini ekle.
- Kabul kriterleri: Kurulum sayfası sekme simgesini bildirir ve üretim sunucusu PNG varlığını 200 ile döndürür.
- Doğrulama: Vite, yönetim kökünde simgeyi paketledi. Temiz Compose ve Chromium SMTP smoke testi gerçek PNG yanıtını, kurulum ile oturumu doğruladı. `pnpm verify --maxWorkers=2` ile 1.697 test geçti.

### P2-T08ay — Doğrudan açılışta hazır çalışma zamanı haritası
- [x] Durum
- Bağımlılık: P2-T08av, P2-T08aw
- Referans: §2.6, `01 §7`, ADR 0283, ADR 0298
- Dosyalar: Yönetim belge üretimi, editör çalışma zamanı yükleyicisi ve Node/Chromium testleri
- İş: Normal üretim açılışında aynı form ve tenant için doğrulanmış hazır haritadan eklentileri yükle.
- Kabul kriterleri: İkinci belge isteği engellense bile doğrudan editör açılır. Başka belgeden geçiş kanonik haritayı alır. Gerçek eklenti hatasının kurtarma akışı çalışır.
- Doğrulama: Düzeltmeden önce ikinci belge isteği 503 olduğunda canlı kurulumdaki iki form aynı kurtarma ekranını gösterdi. Düzeltmeden sonra iki form üretim Chrome’da engel altında açıldı ve konsol temiz kaldı. Beş Chromium/PostgreSQL senaryosu, iki sunucu testi, 1.697 genel doğrulama testi, SDK API raporu ve temiz Compose Chromium SMTP smoke geçti.

### P2-T08az — AI eylemleriyle araç çubuğu yerleşimi
- [x] Durum
- Bağımlılık: P2-T08ay, P2-T17f
- Referans: §2.6, ADR 0301
- Dosyalar: Builder araç çubuğu stilleri ve Chromium geometrisi
- İş: Masaüstünde görünüm sekmeleri ve eylemlerin çakışmasını kaldır. 390 pikselde üç sekmeyi ve yayını tek satırlı gruplarında tut.
- Kabul kriterleri: 1.440 ve 1.120 pikselde kayıt durumu görünüm sekmeleriyle örtüşmez. 390 pikselde üç sekme aynı satırdadır ve yayın eylemi araç çubuğuna sığar.
- Doğrulama: Düzeltme öncesi üretim ve Vite kaydın sekmelerle 39 piksel örtüştüğünü gösterdi. Düzeltme sonrası iki geometri ve sohbet, iki komut ve bir kısa eşzamanlı düzenleme/yayın koşusu geçti. `pnpm verify --maxWorkers=2` ile 1.701 test ve SDK API denetimi geçti.

### P2-T08az1 — AI araçlarıyla birlikte form adını görünür tut
- [x] Durum
- Bağımlılık: P2-T08az
- Referans: §2.6, ADR 0693
- Dosyalar: builder üst çubuk stilleri ve Chromium geometrisi
- Kabul kriterleri: 1.440 ve 1.120 pikselde form adı görünür, sekmeler doğal genişliğinde kalır ve kayıt durumu sekmelerle örtüşmez. 390 pikselde form adı ile yayın düğmesi görünür ve sekmeler tek satırda kalır.
- Doğrulama: Üretim ve Vite Chromium senaryoları geçti. 1.440 piksel Türkçe ekran görüntüsünde örnek form başlığı tam göründü. Temiz Docker kurulumunda tarayıcıdan giriş ve yeniden başlatma geçti. `pnpm verify --maxWorkers=2` ile 2.483 genel test ve altı süre testi geçti.

### P2-T08az2 — Tuvalin sayfa şeridini ve eylemlerini grupla
- [x] Durum
- Bağımlılık: P2-T08ad, P2-T08az1
- Referans: §2.6, ADR 0693 ve ADR 1284
- Dosyalar: `packages/builder-react/src/builder.tsx`, `packages/builder-react/src/builder.module.css`, `packages/postgres/src/builder-editor.integration.test.ts`
- Kabul kriterleri: Sayfa şeridi form araçlarının üzerinde ayrı gruptur. 1.440, 1.120 ve 390 pikselde araçlar taşmaz. Form adı ve görünüm sekmeleri ADR 0693 yerleşimini korur. Tarayıcı provası, genişlik değişiminden sonra sayfa şeridi ve araçların konumunu aynı DOM ölçümünde karşılaştırır.
- Doğrulama: Dört PostgreSQL destekli üretim ve Vite senaryosu geçti. Türkçe önizlemede üç genişlikte yatay taşma ve axe ihlali gözlenmedi. Genel doğrulamada 3.025 test geçti.

### P2-T08ba — Dar ekrana geçişte ilk alan seçimi
- [x] Durum
- Bağımlılık: P2-T08az
- Referans: §2.6, `07 §3`, ADR 0315
- Dosyalar: Builder alan/palet eylemleri ve Chromium layout history testi
- İş: Geçerli genişliği kullanıcı eylemi anında oku.
- Kabul kriterleri: Genişten dara geçişte media query olayı teslim edilmese de ilk alan seçimi ayar dialog'unu açar. Mobil gruplama ve odak çalışır.
- Doğrulama: Vite ve üretim senaryolarında bildirim gecikmesinde hata yeniden üretildi. Düzeltmeden sonra beş Chromium senaryosu, 1.702 genel test ve SDK API raporu geçti.

### P2-T08bb — Önceki önbellekle güvenli editör açılışı
- [x] Durum
- Bağımlılık: P2-T08ay
- Referans: §2.6, `01 §7`, ADR 0322
- Dosyalar: İstemci eklenti URL üretimi, HTTP önbelleği, doldurma bootstrap ve Chromium testleri
- İş: Üretim import map'te doğrulanmış içerik özetini URL'ye ekle.
- Kabul kriterleri: Aynı paket sürümüne ait önceki baytlar Chrome önbelleğindeyken güncel editör açılır. Yanlış özet reddedilir. Doğru özet bütünlük denetimini ve değişmez önbelleği korur.
- Doğrulama: Canlı önceki önbellekte SRI reddi yeniden üretildi. Düzeltmeden sonra 13 HTTP, Chromium ve PostgreSQL testi, 1.709 genel test, SDK API raporu ve Compose Chromium SMTP smoke geçti.

### P2-T08bc — Form ayarlarını editörün tek penceresinde topla
- [x] Durum
- Bağımlılık: P2-T08az, P2-T09c
- Referans: §2.6, ADR 0620
- Dosyalar: Builder tuval araç çubuğu, Radix ayar paneli, yönetim çevirileri, Chromium testleri
- Kabul kriterleri: Doldurma, bildirimler ve dillere aynı düğmeden klavyeyle erişilir. Ayar girişleri sekme değişince kaybolmaz. Kapatınca tetikleyici odaktadır. 390 pikselde pencere ve tuval yatay taşmaz. Mevcut çeviri ve ayar kaydetme akışları çalışır.
- Doğrulama: Dokuz gerçek PostgreSQL Chromium senaryosu ve beş tarayıcı birim testi geçti. Canlı demoda kuruluş girişi, üç sekme, 390 piksel görünüm ve kapatma odağı doğrulandı. 2406 genel ve altı süre testi geçti.

### P2-T09 — Inspector ve çeviri modu
- [x] Durum
- Bağımlılık: P2-T08, P2-T09a, P2-T09b, P2-T09c, P2-T09d, P2-T09e, P2-T09f, P2-T09g, P2-T09h, P2-T09i, P2-T09j, P2-T09k
- Referans: §2.6, `06 §8`
- Dosyalar: `packages/builder-react/src/inspector/*`, `auto-props-form.tsx`, `translation-mode.tsx`
- İş: sekmeler, i18n metin editörü, key düzenleme (yayınlanmış key uyarısı), tip değiştirme (`node.changeType` + `migrateProps` veya uyumlu props eşlemesi), propsSchema'dan otomatik form (vld şema yürüyücüsü), validator listesi editörü, çeviri modu ve eksik çeviri listesi.
- Kabul kriterleri: Her çekirdek tipin tüm props'u inspector'dan düzenlenebilir (otomatik test: propsSchema alanları ↔ inspector kontrolleri).
- Doğrulama: Gerçek PostgreSQL katalog denetimi her çekirdek prop için inspector kontrolü olduğunu doğruladı. Önceki alt görevler dil düzeni, veri anahtarı, tip değişimi, doğrulama ve baskı ayarlarını kapsadı.

### P2-T09a — Temel alan seçeneklerini düzenle
- [x] Durum
- Bağımlılık: P2-T08ad, P2-T07a3
- Referans: §2.6, `06 §3.1, §8`, ADR 0171
- Dosyalar: SDK katalog alan şeması, builder-core katalog özellikleri, builder-react ayarlar paneli, yönetim çevirileri, Chromium senaryosu
- İş: Alan seçenekleri sekmesinde metin, sayı, tam sayı, boolean ve metin enum özelliklerini göster. Eşleşen tipin vld şemasıyla toplu doğrula.
- Kabul kriterleri: Sayı alanının alt ve üst sınırı ile birimi birlikte düzenlenir. Geçersiz sınırlar revizyon üretmez. Geçerli ayarlar önizlemede görünür ve geri alınır. Gösterilemeyen özellikler değişmeden saklanır.
- Doğrulama: Üretim ve Vite Chromium senaryolarında sayı sınırları, birimi ve binlik ayırıcı, derecelendirme simgesi ve geri alma sınandı. Geçersiz seçenekler PostgreSQL revizyonunu değiştirmedi. 5 hedef test ve `pnpm verify --maxWorkers=2` ile 1.434 test geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T09b — Alan açıklaması ve yardım metni
- [x] Durum
- Bağımlılık: P2-T08ao, P2-T09a
- Referans: §2.6, `04 §6`, ADR 0185, ADR 0194
- Dosyalar: builder-react Genel ayarları, yönetim çevirileri, Chromium düzenleyici senaryosu
- İş: Alan açıklamasını ve yardım metnini Genel ayarların Radix grubundan düzenle. Geçerli metin düzenlemelerinin odaktan çıkınca birlikte kaydolmasını sağla.
- Kabul kriterleri: Grup içinde odağı taşımak revizyon yazmaz. Geçerli dört alan metni bir adımda kaydolur ve geri alınır. Önizlemede görünür metinler alanın erişilebilir açıklamasına bağlanır.
- Doğrulama: Üretim ve Vite Chromium koşuları dört işlemin PostgreSQL'de aynı işlem kimliği altında kaydolduğunu, bir geri alma adımını ve erişilebilir açıklamayı sınadı. `pnpm verify --maxWorkers=2` 1.474 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T09c — Tasarımda form dilleri ekle
- [x] Durum
- Bağımlılık: P2-T01, P2-T02, P2-T08ad, P2-T12b
- Referans: §2.1, §2.2, §2.6, `04 §2, §4`, `07 §4.4`, ADR 0203
- Dosyalar: builder-core add op, dönüşüm ve geçmiş, builder-react form dilleri dialogu, yönetim çevirileri ve testler
- İş: Formun yapılandırılmış dillerini Radix dialogunda listele. Sık kullanılan dillerin seçilmesini ve geçerli BCP 47 dil etiketlerinin yazılmasını sağla. Yeni dil için geri alınabilir ekleme işlemi kullan.
- Kabul kriterleri: Varsayılan dil işaretlenir. Geçersiz ve yinelenen kod revizyon yazmaz. Eşzamanlı farklı dil eklemeleri korunur. Eklenen dil önizlemede seçilebilir. Geri alma yalnız kullanılabilir dil listesini geri yükler.
- Doğrulama: 24 hedef test geçti. Üretim ve Vite Chromium koşuları geçersiz ve yinelenen kodun revizyon üretmediğini, form dili seçimini ve PostgreSQL'de metinleri koruyan geri almayı doğruladı. `pnpm verify --maxWorkers=2` 1.487 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T09d — Düzenleyicide sayfa ve alan çevirileri
- [x] Durum
- Bağımlılık: P2-T09c, P2-T09b, P2-T08aj
- Referans: §2.6, `04 §2, §5, §6`, ADR 0204
- Dosyalar: builder-react çeviri paneli, Form dilleri dialogu, yönetim çevirileri ve Chromium senaryosu
- İş: Etkin sayfanın kaynak metinlerini ve hedef dil düzenleyicisini göster. Eksik çevirileri filtrele ve tek metin düzenlemesini mevcut yerelleştirilmiş op ile kaydet.
- Kabul kriterleri: Yalnız hedef dilin metni güncellenir ve geri alınır. Eksikler filtresi güncellenir. Çeviri etkin dilin önizlemesinde görünür. Kaynak metin masaüstünde hedefin yanında, dar görünümde üstünde okunabilir.
- Doğrulama: Üretim ve Vite Chromium koşuları eksikler filtresini, yan yana ve 390 pikselde alt alta yerleşimi, Türkçe önizlemeyi ve İngilizce metni koruyan geri almayı gerçek PostgreSQL taslağında doğruladı. `pnpm verify --maxWorkers=2` 1.487 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T09e — Alana doğrulayıcı ekle, düzenle ve kaldır
- [x] Durum
- Bağımlılık: P2-T07b6, P2-T08, P2-T09a
- Referans: §2.6, `04 §6`, `06 §3.2, §8`, ADR 0234
- Dosyalar: SDK katalog doğrulayıcıları, builder-core katalog ve uyumluluk, builder-react doğrulama paneli ve çevirileri, Chromium senaryosu
- İş: Alanla uyumlu yerel doğrulayıcıyı Doğrulama sekmesine ekle. Parametreleri ve yerelleştirilmiş özel mesajı düzenle. Eşzamanlı kayıt değişikliğini yönet.
- Kabul kriterleri: Geçersiz parametre ve eşzamanlı çakışma revizyon üretmez. Kural ekleme, düzenleme, kaldırma ve geri alma görünür. Doğru alan tipi seçilir ve önizleme özel mesajı kullanır.
- Doğrulama: Üretim ve Vite Chromium senaryoları uygunsuz kuralı gizlemeyi, parametre ve çakışma reddini, diğer dildeki mesajı ve koşulu korumayı, odak dönüşünü, kaldırma ve geri almayı gerçek PostgreSQL taslağında sınadı. Önizleme özel mesajı gösterdi, yayın doğrulayıcıyı kilitledi. SDK API raporu ve `pnpm verify --maxWorkers=2` ile 1.567 test geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T09f — Doğrulama kuralına koşul ekle
- [x] Durum
- Bağımlılık: P2-T09e, P2-T10n
- Referans: §2.6, `04 §6`, `05 §13`, ADR 0235
- Dosyalar: builder-core doğrulama koşulu planı, builder-react kural dialogu ve görsel koşul denetimi, admin çevirileri, Chromium senaryosu
- İş: İsteğe bağlı koşulu görsel kural veya WFX olarak ayarla. Motor sonucunu kayıttan önce denetle.
- Kabul kriterleri: Görsel koşul aynı kural adımında kaydedilir. Boolean olmayan ifade revizyon üretmez. Önizlemede diğer cevaba göre doğrulayıcı açılır ve kapanır. Koşulu kaldırma ve geri alma tarayıcıdan çalışır.
- Doğrulama: Dört üretim/Vite Chromium koşusu doğrulama ve tekrar grubu akışlarını gerçek PostgreSQL ile sınadı. Bir sayı alanının değeri değiştirilerek aynı cevabın koşula bağlı olarak reddedildiği ve geçtiği doğrulandı. Geçersiz ifade revizyon üretmedi. `pnpm verify --maxWorkers=2` ile 1.569 test geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T09g — Doğrulama sınırını diğer cevaplara bağla
- [x] Durum
- Bağımlılık: P2-T09f, P2-T07b6
- Referans: §2.6, `04 §6`, `05 §9.5`, `06 §3.2`, ADR 0236
- Dosyalar: SDK validator katkısı, engine ifade çözümlemesi, etkin validator metadata ve yayın denetimi, core-validators, builder-core, builder-react, admin çevirileri, dağıtım kilidi ve tarayıcı senaryosu
- İş: Standart sayısal sınır parametresini sabit değer veya ifade olarak düzenle. İfade sonucunun tipini istemci ve sunucu denetlesin.
- Kabul kriterleri: Bir form alanının cevabıyla eşik değişir. Yanlış tipte ifade kaydolmaz ve API ile gelirse yayımlanamaz. Formül ve sabit değer arasında geçiş ile geri alma korunur. Desen girişi sabit kalır.
- Doğrulama: `pnpm verify --maxWorkers=2` ile 1.571 test, 70 gerçek PostgreSQL testi, SDK API raporu, core-validators conformance ve temiz Compose kurulum/yeniden başlatma testi geçti. Üretim ve Vite Chromium koşuları kuralın mevcut formülünü, klavyeyle alan bulmayı, yanlış tipi, 422 yayın reddini, geri almayı ve değişen eşikleri sınadı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T09h — Cevap alanının veri anahtarını değiştir
- [x] Durum
- Bağımlılık: P2-T09a, P2-T08, P2-T13b
- Referans: §2.6, `04 §6`, `05 §2, §9`, ADR 0242
- Dosyalar: builder-core anahtar planı ve ifade rebinding, builder-react Genel ayar dialogu, admin form metadata ile çevirileri, Chromium senaryosu
- İş: Alan ve tekrar anahtarını güvenle değiştir. Kural başvurularını güncelle. Yayın durumunu önceden göster.
- Kabul kriterleri: Aynı kapsamdaki tekrar eden veya hatalı isim kaydolmaz. Başvuru, anahtar ve geri alma birlikte çalışır. Kardeş tekrar bağlamı ve geçmiş yayın korunur.
- Doğrulama: Dört üretim/Vite Chromium koşusu alan anahtarı ve görünürlük açıklamalarını sınadı. Yayın uyarısı aynı oturumda görünür oldu, yanlış ve yinelenen anahtarlar kayıt üretmedi, bağlı kural yeni anahtarla çalıştı. Gerçek PostgreSQL'de geri alma, yineleme ve yayınlanmış eski şema doğrulandı. `pnpm verify --maxWorkers=2` ile 1.589 test, 80 PostgreSQL testi ve yerel üretim imajı geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T09i — Cevap alanının tipini değiştir
- [x] Durum
- Bağımlılık: P2-T09a, P2-T08, P2-T07b7
- Referans: §2.6, `04 §6, §7`, `06 §3.1`, ADR 0243
- Dosyalar: builder-core tip değiştirme planı, builder-react Genel ayar dialogu, admin çevirileri, Chromium senaryosu
- İş: Etkin cevap tipi seç. Aynı tipin yeni sürümüne eklenti göçünü uygula. Uyumlu prop'ları taşı ve motoru doğrula.
- Kabul kriterleri: Kısa metin uzun metne geçerken etiket, anahtar ve karakter sınırı korunur. Geçersiz referans tipi eski kayıt ve revizyonu korur. Tip ve seçenekler tek adımda geri alınabilir.
- Doğrulama: Dört Chromium/PostgreSQL koşusu ve iki tip planı testi geçti. Kısa metin uzun metne dönüşürken kimlik, etiket, anahtar, yerleşim ve karakter sınırı korundu. Bir metin karşılaştırmasına bağlı alan sayıya geçirilmedi ve revizyon değişmedi. `pnpm verify --maxWorkers=2` ana çalıştırmasında 1.587 test, SDK API denetimi ve 82 PostgreSQL testi geçti. Yerel imajın demo editörü HTTP 200 döndürdü. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T09j — Yerleşim, baskı ve ileri alan ayarları
- [x] Durum
- Bağımlılık: P2-T08, P2-T09a, P2-T09d
- Referans: §2.6, `04 §2, §6`, `06 §8`, ADR 0244
- Dosyalar: builder-core baskı etiketi yolu ve ifade denetimi, builder-react Genel ve çeviri panelleri, yönetim çevirileri, Chromium senaryosu
- İş: Yeni satır, baskı ve alan veri seçeneklerini Genel sekmesine ekle. Baskı etiketini formun çeviri listesine ekle. Node ve blok kimliğini göster.
- Kabul kriterleri: Yeni satır canvas yerleşimini değiştirir. Baskı seçenekleri bir kayıtta geri alınabilir. Baskı etiketi için hatalı WFX kaydı engeller ve dil bazında güncelleme diğer dilleri korur. Alan verisi seçenekleri sadece cevap alanında görünür. Kimlik mobilde taşmadan okunur.
- Doğrulama: İki üretim/Vite Chromium koşusu gerçek canvas satırını, baskı ayarının tek adımda geri alınıp yinelenmesini, bozuk ifadelerin reddini, diğer dildeki etiketin korunmasını ve mobil veri seçeneklerini sınadı. `pnpm verify --maxWorkers=2` ana çalıştırmasında 1.587 test, SDK API denetimi ve 84 PostgreSQL testi geçti. Yerel imajın demo editörü HTTP 200 döndürdü. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T09k — Çekirdek alan seçeneklerinin tam katalog kapsaması
- [x] Durum
- Bağımlılık: P2-T07a11, P2-T07b11, P2-T09a, P2-T09d
- Referans: §2.6, `04 §7`, `06 §8`, ADR 0254
- Dosyalar: çekirdek alan metadata, builder-core katalog özellikleri, inspector dosya referansı, çeviriler ve PostgreSQL senaryosu
- İş: Çizim artalanı ve puan ölçeğinin uç metinlerini düzenlenebilir yap. Katalogdaki yerelleştirilmiş seçenekleri çeviri panelinde göster ve doğrula. Etkin gerçek katalog için her şema alanının inspector kontrolünü doğrula.
- Kabul kriterleri: Her çekirdek props anahtarı bir kontrol üretir. Uç metinleri önizlemede görünür ve diğer dil korunur. Dosya referansı kaydedilir ve tek işlemde kaldırılabilir. Hatalı değer yeni revizyon üretmez.
- Doğrulama: Üretim ve Vite PostgreSQL senaryoları etkin çekirdek katalogdaki tüm props anahtarlarını inspector desenlerine eşledi. Ölçeğin yerel metni önizlemede göründü ve ilk dili temizlemek ikinci dili korudu. Artalan referansı eksik alanla kaydolmadı, tam değer kaldırılıp geri alındı. `pnpm verify --maxWorkers=2` ile 1.609, `pnpm test:db --maxWorkers=2` ile 102 test ve core-fields conformance geçti. Yerel denetim Strkit için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T10 — Kural editörü
- [x] Durum
- Bağımlılık: P2-T09, P2-T10a, P2-T10b, P2-T10c, P2-T10d, P2-T10e, P2-T10f, P2-T10g, P2-T10h, P2-T10i, P2-T10j, P2-T10k, P2-T10l, P2-T10m, P2-T10n
- Referans: §2.7, `05`
- Dosyalar: `packages/builder-react/src/logic/{rule-editor,visual,expression-input,autocomplete,ast-visual}.tsx`
- İş: görsel ↔ ifade modu, otomatik tamamlama, satır içi tanılama, referans vurgulama, canvas mantık rozetleri ve bağımlılık vurgusu.
- Kabul kriterleri: Görsel alt kümedeki 500 rastgele AST için görsel → kaynak → görsel round-trip birebir.
- Doğrulama: 500 deterministik görsel koşul ağacı Node ve Chromium’da WFX kaynağına dönüştürülüp aynı ağaç olarak ayrıştırıldı. Alt görevlerin gerçek düzenleyici senaryoları iki düzenleme kipini, hata yerini, alan vurgusunu ve sayfa yönlendirmesini kapsadı.

### P2-T10a — Alan görünürlüğü için görsel koşul
- [x] Durum
- Bağımlılık: P2-T08al, P2-T09a, P2-T12a
- Referans: §2.7, `05`, `04 §6`, ADR 0179
- Dosyalar: builder-core görsel kural dönüşümü ve testleri, builder-react Mantık sekmesi, yönetim çevirileri, Chromium düzenleyici senaryosu
- İş: Kök kapsamdaki alan için görünürlüğü Radix seçimleriyle düzenle. Sayı karşılaştırması ile metin ve boolean eşitliğini, boşluk denetimiyle birlikte ortak parser ve printer'a bağla.
- Kabul kriterleri: Geçerli koşul tek revizyonla kaydolur ve önizlemede tepki verir. Döngü oluşturan koşul revizyon üretmez. Basit mevcut ifadeler görsel olarak okunur, kapsam dışı ifadeler salt okunur gösterilir.
- Doğrulama: 20 hedef test geçti. Üretim ve Vite Chromium senaryoları görsel koşulu, önizlemedeki görünürlüğü ve döngü reddinde değişmeyen PostgreSQL revizyonunu doğruladı. `pnpm verify --maxWorkers=2` 1.456 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T10b — Standart form fonksiyonlarını hazırla
- [x] Durum
- Bağımlılık: P1-T23a, P2-T08ab, P2-T10a
- Referans: `05 §6`, `06 §8`, ADR 0076, ADR 0157, ADR 0180
- Dosyalar: standart dağıtım bağımlılıkları ve eklenti kilidi, kuruluş kurulum servisi, demo tohumlama, PostgreSQL ve Chromium senaryoları
- İş: Standart WFX eklentisini dağıtıma ekle. Hazır kurulumda yeni kuruluşun varsayılan fonksiyon tercihini yaz ve demo seed'de eksik varsayılan tercihleri tamamla.
- Kabul kriterleri: Yalnız kurulu çekirdek sürüm tercih oluşturur. Tekrarlanan demo seed önceki açık veya kapalı seçimi korur. Chromium standart eklenti etkin olduğunda boşluk işlemini kaydeder ve ortak motorla uygular.
- Doğrulama: Dondurulmuş kurulum, 60 PostgreSQL testi ve `pnpm verify --maxWorkers=2` ile 1.456 test geçti. Üretim Chromium koşusu etkin standart fonksiyonları, Vite koşusu eklentisiz karşılaştırmayı sınadı. Mevcut yerel demo kuruluşunda eklenti `0.1.0` etkin. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T10c — Alan zorunluluğu için görsel koşul
- [x] Durum
- Bağımlılık: P2-T09a, P2-T10a, P2-T10b
- Referans: §2.7, `04 §6`, `05`, ADR 0182
- Dosyalar: builder-core ortak alan kuralı, builder-react Mantık sekmesi ve genel ayarlar, yönetim çevirileri, Chromium senaryosu
- İş: Mantık sekmesinde zorunluluğu isteğe bağlı, her zaman veya koşulla ayarlanabilir yap. Ortak motor analiziyle mevcut taslak işlemini kullan.
- Kabul kriterleri: Koşullu zorunluluk yanıt değişimine tepki verir. Etkin koşulda boş alan doğrulama hatası verir. Genel ayarlar kuralı işaretler. Kural tek adımda geri alınır.
- Doğrulama: 11 hedef test geçti. Üretim ve Vite Chromium koşuları zorunluluk ve hata durumunun tepki vermesini, genel ayarlar açıklamasını ve geri almayı gerçek PostgreSQL ile sınadı. `pnpm verify --maxWorkers=2` 1.458 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T10d — Seçenek etiketleriyle görsel koşul
- [x] Durum
- Bağımlılık: P2-T07a7, P2-T10c
- Referans: §2.7, `04 §6.2`, `05 §4`, ADR 0189
- Dosyalar: builder-core görsel kural dönüşümü, builder-react kural paneli, yönetim çevirileri, Chromium düzenleyici senaryosu
- İş: Statik tek seçimli alanın değeri Radix seçim listesinden seçilir. Var olan kuralın seçeneği ve güncel etiketi gösterilir.
- Kabul kriterleri: Etiket değişince motor aynı kalıcı değeri karşılaştırır. Kaldırılan seçenek mevcut kuralı değiştirmez ve editörde işaretlenir. Dinamik seçeneklerde mevcut metin denetimi sürer.
- Doğrulama: 12 hedef test ve `pnpm verify --maxWorkers=2` ile 1.465 test geçti. Üretim ve Vite Chromium koşuları etiketle seçim, yeniden adlandırma, önizlemede aynı değerle etkinleşen kural, kaldırılan seçenek ve geri almayı gerçek PostgreSQL ile sınadı. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T10e — Çoklu seçim için görsel kural
- [x] Durum
- Bağımlılık: P2-T07a9, P2-T10d
- Referans: §2.7, `04 §6.2`, `05 §4`, ADR 0192
- Dosyalar: builder-core görsel kural dönüşümü, builder-react kural paneli, yönetim çevirileri, Chromium düzenleyici senaryosu
- İş: Statik çoklu seçimde açık seçeneği etiketle belirle. Seçili ve seçili değil koşullarını ortak motor ifadelerine dönüştür.
- Kabul kriterleri: Kural girilen yanıta göre aynı önizlemede tepki verir. İki üyelik operatörü parser ve printer ile eşleşir. Boş seçim ve seçili değer kararlı değer üzerinden doğrulanır.
- Doğrulama: 14 hedef test ve `pnpm verify --maxWorkers=2` ile 1.470 test geçti. Üretim ve Vite Chromium koşuları boş ve seçili cevapta iki üyelik koşulunu ve değişmeyen PostgreSQL revizyonunu doğruladı. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T10f — Kullanılabilirlik, salt okunur ve sabit görünürlük
- [x] Durum
- Bağımlılık: P2-T10a, P2-T10c, P2-T10e
- Referans: §2.7, `04 §6`, `05 §8, §9`, ADR 0205
- Dosyalar: builder-core görsel kural değerleri, builder-react Mantık sekmesi, yönetim çevirileri ve testler
- İş: Kullanılabilirlik ve salt okunur kurallarını ortak görsel düzenleyiciden yönet. Şema gerektirdiğinde sabit değerleri WFX metnine dönüştür ve açılışta modu tanı.
- Kabul kriterleri: Sabit gizli seçimi saklanır ve tekrar açıldığında görünür. Koşullar önizlemede etkin, devre dışı ve salt okunur durumlarını doğru gösterir. Salt okunur mevcut yanıtı korur. Döngü ve tip denetimi uygulanır. Değişiklikler geri alınır.
- Doğrulama: 12 görsel kural testi ve iki Chromium düzenleyici senaryosu geçti. Gizli sabiti, devre dışı ve salt okunur geçişleri, korunan değer, döngü ve tip denetimi, geri alma ve PostgreSQL revizyonları sınandı. `pnpm verify --maxWorkers=2` 1.487 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T10g — Alan kurallarının WFX kaynağını düzenle
- [x] Durum
- Bağımlılık: P2-T10f
- Referans: §2.7, `04 §6`, `05 §2, §4, §8`, ADR 0206
- Dosyalar: builder-core ifade hatası köprüsü, builder-react kural sekmeleri, yönetim çevirileri ve Chromium senaryosu
- İş: Dört boolean alan kuralına bir WFX ifade girişi ekle. Kayıtlı kaynağı aç, sözdizimi konumunu göster, uygulamadan önce form motoruyla doğrula.
- Kabul kriterleri: Hatalı sözdizimi ve boolean olmayan sonuç revizyon oluşturmaz. Birleşik ifade kaydedilir ve önizlemede çalışır. Görsel alt kümeye geri dönen ifade görsel denetimlerde açılır. Değişiklikler geri alınır.
- Doğrulama: 14 hedef test geçti. Üretim ve Vite Chromium koşuları iki satırlı sözdizimi hatasını, boolean tip denetimini, birleşik ifadenin önizlemesini, Görsel sekmesine dönüşü ve PostgreSQL geri almayı doğruladı. `pnpm verify --maxWorkers=2` 1.487 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T10h — WFX ifadesini renklendir
- [x] Durum
- Bağımlılık: P2-T10g
- Referans: §2.7, `05 §2, §8`, ADR 0207
- Dosyalar: builder-react ifade girişi ve Codeshine WFX dil tanımı, derleme bağımlılığı, codeguardian sınırı ve testler
- İş: İfade sekmesinde WFX sözcükleri, bağlamlar ve sabitleri Codeshine ile renklendir. Kaydırma, seçim ve erişilebilirliği yerel textarea ile sürdür.
- Kabul kriterleri: Renklendirilen metin kaynakla birebir eşleşir. İşaretleme metin olarak çizilir. Yatay ve dikey kaydırma hizası korunur. Zorunlu renk kipinde metin kullanılabilir. Bozuk ifade mevcut tanılamayı göstermeye devam eder.
- Doğrulama: Dondurulmuş kurulum ve 3 hedef test geçti. Üretim ve Vite Chromium koşuları bağlam rengi, metin kaçışını, iki eksenli kaydırmayı ve zorunlu renk kipini doğruladı. `pnpm verify --maxWorkers=2` 1.488 testle geçti. Tam PostgreSQL paketinde 60 test geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T10i — WFX alan, işlev ve bağlam önerileri
- [x] Durum
- Bağımlılık: P2-T10h
- Referans: §2.7, `05 §3, §4, §6`, ADR 0208
- Dosyalar: builder-core form kapsamı ve öneri listesi, builder-react ifade menüsü, yönetim çevirileri ve testler
- İş: Etkin alan etiketlerini ve anahtarlarını, işlev imzalarını ve form bağlamlarını Radix menüsünde göster. Klavye kısayoluyla imleçteki ön eki tamamla.
- Kabul kriterleri: Yalnız geçerli kök kapsam alanları ve etkin işlevler önerilir. İmleç veya seçim çevresindeki metin korunur. İşlev argümanları için imleç paranteze yerleşir. Menü fare ve klavyeyle çalışır. Öneri tek başına taslağa yazmaz.
- Doğrulama: Beş hedef test geçti. Üretim ve Vite Chromium koşuları seçilen metnin değişimini, klavyeyle bağlam tamamlamayı, odağı ve değişmeyen PostgreSQL revizyonunu doğruladı. Üretimde etkin işlevin imza ve parantez konumu sınandı. `pnpm verify --maxWorkers=2` 1.492 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T10j — Görsel kurala birden çok koşul ekle
- [x] Durum
- Bağımlılık: P2-T10f, P2-T10g, P2-T10i
- Referans: §2.7, `04 §6`, `05 §2, §4, §8`, ADR 0213
- Dosyalar: builder-core görsel kural dönüşümleri, builder-react kural paneli, yönetim çevirileri ve testler
- İş: Aynı mantık kuralında birden çok koşul düzenle. Grup için tümü veya herhangi biri kipini seç. Eklenen koşulun alan seçicisini odakla.
- Kabul kriterleri: Tek kural WFX kaynağıyla bütünlük korunur. İki veya daha çok koşul mevcut işlemin tek kaydıyla saklanır. Görsel alt kümeye uymayan kurallar ifade modunda açılır. Koşul eklemek veya çıkarmak kaydetmeden revizyon yazmaz. Bir koşul kaldığında tekli denetim ve kaynak biçimi kullanılır.
- Doğrulama: 500 grup gidiş dönüşü ve 16 hedef test geçti. Üretim ve Vite Chromium koşuları eklenen satırın odağını, tümü ve herhangi biri kipini, ikinci koşulun yeniden açılmasını, önizlemede görünürlüğü ve tek PostgreSQL revizyonunu doğruladı. `pnpm verify --maxWorkers=2` 1.501 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T10k — İfade menüsündeki başvuruyu tuvalde vurgula
- [x] Durum
- Bağımlılık: P2-T10i, P2-T10j, P2-T06a
- Referans: §2.6, §2.7, `05 §3`, `06 §8`, ADR 0214
- Dosyalar: builder-core başvuru önerileri, builder-react ifade menüsü ve çalışma alanı, renderer tasarım çerçevesi ve testler
- İş: Alan önerisinin işaretçi ve odak durumunu açık tuvaldeki kartla ilişkilendir.
- Kabul kriterleri: Yalnız önerilen kart vurgulanır. Odak ve işaretçi çıkışı veya menünün kapanması vurguyu kaldırır. Öneri seçimi, taslak revizyonu ve asıl kart seçimi kendi mevcut davranışlarını korur.
- Doğrulama: Beş hedef test geçti. Üretim ve Vite Chromium koşuları kesikli çerçeveyi, işaretçiyi bağlam önerisine taşıma ve Escape ile temizlemeyi, klavye odağını ve mevcut seçimi korumayı doğruladı. `pnpm verify --maxWorkers=2` 1.501 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T10l — Görsel kurala iç grup ve tersleme ekle
- [x] Durum
- Bağımlılık: P2-T10j, P2-T10k
- Referans: §2.7, `04 §6`, `05 §2, §4, §8`, ADR 0215
- Dosyalar: engine parantez bilgisi, builder-core alt küme dönüşümü, builder-react kural paneli, yönetim çevirileri ve testler
- İş: Ana gruba tek seviyede iç grup ekle. Koşul ve grubun sonucunu tersine çevir. Aynı bağlacı kullanan iki seviyeyi parantezle koru.
- Kabul kriterleri: İç grubun bağlacı üst gruptan bağımsızdır. Geçerli görsel ağaç WFX kaynağına dönüşüp geri açılır. Bir koşula indirgenen grup sadeleşir. Üçüncü grup seviyesi ve görsel alt kümeye uymayan ifadeler İfade sekmesinde açılır.
- Doğrulama: 500 görsel ağaç gidiş dönüşü ve 54 hedef test geçti. Üretim ve Vite Chromium koşuları iç grubu eklemeyi, tersleme ile değişen önizleme görünürlüğünü, grubun tekrar açılmasını ve tek koşula sadeleşmesini gerçek taslakta doğruladı. `pnpm verify --maxWorkers=2` 1.503 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T10m — Sayfa akışını düzenle
- [x] Durum
- Bağımlılık: P2-T08aj, P2-T10l, P2-T12a
- Referans: §2.7, §2.9, `04 §5`, `05 §4`, ADR 0221
- Dosyalar: builder-core sayfa akış planı, builder-react ayarlar ve ortak WFX denetimi, yönetim çevirileri, Chromium düzenleyici senaryosu
- İş: Sayfa ayarlarında görünürlük ifadesini, dal koşullarını, hedef sayfayı ve sıralamayı düzenle. Dal listesine gönderim hedefini ekle.
- Kabul kriterleri: Hatalı veya boolean olmayan ifade kaydolmaz. Geçerli akış tek geçmiş adımında saklanır ve geri alınır. İlk eşleşen kural önizlemede uygulanır. Kural olmadığında sonraki görünür sayfa kullanılır. Klavyeyle sıralanabilir. Eşzamanlı kayıt düzenleme sırasında görünür ve korunur.
- Doğrulama: 16 hedef test, iki Chromium senaryosu ve `pnpm verify --maxWorkers=2` ile 1.521 test geçti. Üretim ve Vite düzenleyici koşuları tip hatasını, eşzamanlı akışın yeniden yüklenmesini, WFX başvurusunu, klavyeyle dal sıralamayı, tek adımda geri almayı ve gerçek motor önizlemesini doğruladı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T10m1 — Dal odağını akış güncellemesiyle tamamla
- [x] Durum
- Bağımlılık: P2-T10m
- Referans: §2.7, `04 §5`, ADR 0998
- Dosyalar: builder-react sayfa akış ayarları ve Chromium düzenleyici senaryosu
- Kabul kriterleri: Dal ekleme, sıralama, kaldırma ve kayıtlı akışı yükleme odağı liste güncellenirken bir kez taşır. İlk dal koşulu odaklanır ve hemen ardından hedef seçici klavyeyle açık kalıp sayfa seçimine izin verir.
- Chromium üretim ve Vite provalarında dal koşulu yeni çizim beklemeden odaklandı ve hedef klavyeyle seçildi. Eski derleme aynı odak denetiminde başarısız oldu. `pnpm verify --maxWorkers=2` 2.893 testle geçti.

### P2-T10n — Görsel sayfa koşulları
- [x] Durum
- Bağımlılık: P2-T10m, P2-T10l
- Referans: §2.7, `04 §5`, ADR 0222
- Dosyalar: builder-core kök WFX kapsamı, builder-react sayfa koşulu dialogu, yönetim çevirileri ve Chromium senaryosu
- İş: Sayfa görünürlüğü ve dallanma koşullarında ortak görsel kural denetimini kullan. Koşulu yerel akışa ekle ve düzenleme odağını geri ver.
- Kabul kriterleri: Alan etiketi, karşılaştırma ve değer klavyeyle seçilebilir. Koşul görsel dialogdan akışa eklenir ve kaydetmeden revizyon değişmez. Akış kaydolduğunda önizleme dalı uygular. Metni görsel alt kümeye sığmayan kural WFX alanında düzenlenebilir.
- Doğrulama: 14 hedef test, iki Chromium senaryosu ve `pnpm verify --maxWorkers=2` ile 1.521 test geçti. Üretim ve Vite düzenleyici koşuları klavyeyle koşul oluşturmayı, kayıt öncesi değişmeyen PostgreSQL revizyonunu, yeniden açılışta aynı karşılaştırmayı, odak dönüşünü ve gerçek önizlemeyi doğruladı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T11 — Mantık grafiği görünümü
- [x] Durum
- Bağımlılık: P2-T10, P2-T11a, P2-T11b
- Referans: §2.8
- Dosyalar: `packages/builder-react/src/logic-graph/{layout,graph-view}.tsx`
- İş: katmanlı yerleşim algoritması, SVG çizim, yakınlaştırma/kaydırma, seçim senkronu, döngü vurgusu.
- Kabul kriterleri: 200 düğümlü grafik < 200 ms'de yerleşir; çaprazlama sayısı naif sıraya göre en az %30 az (test fixture'ları).
- Doğrulama: Grafik veri ve yerleşim bütçesi otomatik sınandı. Tasarım ekranına dönüş, sayfa dalları, yakınlaştırma ve döngü görünümü iki gerçek düzenleyici kipinde doğrulandı.

### P2-T11a — Mantık grafiği verisi ve katmanlı yerleşim
- [x] Durum
- Bağımlılık: P2-T10
- Referans: §2.8, `05 §10`, ADR 0256
- Dosyalar: engine analiz seçeneği, builder-core grafik projeksiyonu, builder-react katman yerleşimi ve testler
- İş: Yazılmış WFX bağımlılıklarını, sayfa dallarını ve motorun döngü kenarlarını grafiğe al. Dört geçişli deterministik yerleşim uygula.
- Kabul kriterleri: Yalnız yazılmış bağımlılıklar ve ilgili düğümler gösterilir. Döngü ve bozuk ifade katı yayını durdurur. 200 düğümün yerleşimi 200 ms altında kalır, çaprazlama fixture’da en az yüzde 30 azalır.
- Doğrulama: 42 hedef Node ve Chromium testi geçti. 200 düğümün yerleşimi 200 ms sınırında kaldı, çaprazlamalar aynı katmanların naif sırasına göre en az yüzde 30 azaldı. Katı analiz döngüyü reddederken grafik kenarları sınıflandırdı. `pnpm verify --maxWorkers=2` 1.617 testle geçti, SDK API raporu temiz ve engine ESM gzip 24.940 B. Yerel denetim Strkit için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T11b — Editörde Mantık grafiği sekmesi
- [x] Durum
- Bağımlılık: P2-T11a, P2-T08
- Referans: §2.8, ADR 0256
- Dosyalar: `packages/builder-react/src/logic-graph`, builder sekmeleri, çeviriler ve tarayıcı senaryosu
- İş: Yerleşimi SVG kenarlar ve odaklanabilir düğmelerle göster. Yakınlaştırma, kaydırma, kenar ayrıntıları ve canvas seçimine bağla.
- Kabul kriterleri: Fare ve klavyeyle grafik düğümü ilgili sayfa veya alana götürür. 390 piksel görünüm taşmaz. Döngü kenarı görsel ve metinsel olarak ayırt edilir. Grafiği açmak veya gezinmek taslak revizyonunu değiştirmez.
- Doğrulama: Üretim ve Vite PostgreSQL senaryoları sayfa ve alan odağını, yakınlaştırmayı, kaydırmayı, 390 piksel düzeni, döngü ayrıntılarını ve değişmeyen taslak revizyonunu doğruladı. `pnpm verify --maxWorkers=2` 1.619 testle geçti. İlk tam PostgreSQL turunda ayrı bir seçenek odağı hatası bulundu. ADR 0260 düzeltmesiyle sonraki tam turda 109 PostgreSQL testi geçti.

### P2-T12 — Önizleme ve what-if
- [x] Durum
- Bağımlılık: P2-T08, P2-T12a, P2-T12b, P2-T12c, P2-T12d, P2-T12e
- Referans: §2.9
- Dosyalar: `packages/builder-react/src/preview/*`, `packages/engine/src/runtime/explain.ts`
- İş: önizleme sekmesi, cihaz genişlikleri, dil, test değeri setleri, `engine.explain()` ve "Neden?" paneli.
- Kabul kriterleri: `explain` her hücre türü için doğru iz döner (birim test); önizleme gezinmesi şemadaki `next` kurallarını izler.
- Doğrulama: Alt görevler koşullu form akışını, cihaz genişliğini, dil değişimini, saklanan cevapları, motor izini ve görünürlük açıklamalarını kapsar. T12e sürümünde 78 PostgreSQL testi geçti.

### P2-T12a — Önizlemede form akışını dene
- [x] Durum
- Bağımlılık: P2-T06, P2-T08ad, P2-T08aj
- Referans: §2.9, `04 §5`, ADR 0175
- Dosyalar: builder-react önizleme, yönetim çevirileri, Chromium düzenleyici senaryosu
- İş: Etkin sayfanın incelemesi ile ilk görünür sayfadan başlayan deneme akışı arasında geç. Akışta sayfa gezinmesini ve gönderim denetimini motor üzerinden çalıştır.
- Kabul kriterleri: Formun ilerleme doğrulaması ve koşullu dalı uygulanır. Geri dönüş girilen değerleri korur. Sıfırlama yeni deneme başlatır. Deneme taslak revizyonunu değiştirmez ve gönderim oluşturmaz.
- Doğrulama: Üretim ve Vite Chromium senaryoları zorunlu alanı, koşullu gönderim dalını, geri gezinmeyi, cihaz genişliği değişimini ve sıfırlamayı sınadı. `pnpm verify --maxWorkers=2` 1.438 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T12b — Önizlemede form dili
- [x] Durum
- Bağımlılık: P2-T12a
- Referans: §2.9, `04 §2, §4`, `06 §8`, ADR 0202
- Dosyalar: builder-react önizleme ve sayfa şeridi, yönetim dil bağlama katmanı, renderer dil niteliği, Chromium düzenleyici senaryosu
- İş: Formun yapılandırılmış dillerini Radix seçicide göster. Önizlemenin motor bağlamına, sayfa şeridine ve alan mesajlarına seçili dili ver.
- Kabul kriterleri: Seçim formun varsayılan dilinde başlar. Farklı dilde alan metni ve doğrulama görünür. Eksik sayfa çevirisi varsayılan dile düşer. Dil değişimi yeni test başlatır ve taslak revizyonunu değiştirmez. Tek dilli formda seçici gösterilmez.
- Doğrulama: Üretim ve Vite Chromium koşuları Türkçe ve İngilizce arasında klavyeyle geçişi, yerel doğrulamayı, eksik sayfa çevirisinin varsayılan dilini ve değişmeyen PostgreSQL revizyonunu doğruladı. `pnpm verify --maxWorkers=2` 1.483 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T12c — Önizleme test verilerini kaydet ve yükle
- [x] Durum
- Bağımlılık: P2-T12a, P2-T12b
- Referans: §2.9, `04 §6`, ADR 0239
- Dosyalar: builder-core senaryo şeması, builder-react önizleme senaryo dialogu, renderer tasarım motoruna başlangıç cevapları, admin kullanıcı kapsamı ve çevirileri, Chromium senaryosu
- İş: Test değerlerini tarayıcıya adla kaydet. Formun seçili dilindeki yeni denemeye yükle.
- Güncel şema, kayıt ve yükleme sırasında hassas işaretli alanları, hesaplanan cevapları, dosya referanslarını ve artık şemada bulunmayan anahtarları senaryo dışında bırakır. Bu kural baskı ve PDF tasarımında da geçerlidir. Bkz. [ADR 1181](../../adr/1181-minimize-preview-scenario-values.md).
- Kabul kriterleri: Yeniden yüklemeden sonra birden çok senaryo yüklenebilir. Sıfırlama cevapları temizler. Bozuk kayıt, başka form ve aynı tarayıcıdaki başka kullanıcı kayıtları listelenmez. Tarayıcı işlemleri taslak revizyonunu değiştirmez.
- Doğrulama: `pnpm verify --maxWorkers=2` ile 1.577 test ve 76 gerçek PostgreSQL testi geçti. Üretim ve Vite Chromium koşuları iki senaryoyu kaydetme, aynı adın reddi, yeniden yükleme, klavye odağı, akışa yükleme, sıfırlama ve 390 piksel dialog genişliğini sınadı. Birim testi bozuk kayıt ve kuruluş, kullanıcı, form sınırlarını doğruladı. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T12d — Motor hücresi için değerlendirme izi
- [x] Durum
- Bağımlılık: P2-T06, P2-T12a
- Referans: §2.9, `05 §9.4`, ADR 0240
- Dosyalar: engine yorumlayıcı izleme, çalışma zamanı hücre açıklaması ve testler
- İş: Etkin hücrenin gerçek sonucu, WFX alt ifade ağacı ve uygulanan bağımlılık değerlerini açıkla.
- Kabul kriterleri: Sayfa ve alan görünürlüğü, iç içe tekrar kapsamı, tembel ifade ve öntanımlı değerleri sınanır. İz hesaplaması state veya abone bildirimi değiştirmez.
- Doğrulama: Dört hedef test, `pnpm verify --maxWorkers=2` ile 1.585 test, SDK API raporu ve motor boyutu denetimi geçti. ESM gzip 24.774 B. İz, iki tekrar kapsamındaki bağımlılık adreslerini, önbellekteki varsayılanı, kısa devreyi ve tekrarlanan tembel ifadeyi doğruladı. Açıklama form durumunu ve bildirimleri değiştirmedi. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T12e — Önizlemede görünürlük açıklaması
- [x] Durum
- Bağımlılık: P2-T12d, P2-T12c
- Referans: §2.9, ADR 0240, ADR 0241
- Dosyalar: builder-react önizleme görünürlük dialogu, admin çevirileri ve Chromium senaryosu
- İş: Alan ve tekrar örneği seç. Güncel kural sonucunu ve nedenlerini önizleme içinde göster.
- Kabul kriterleri: Cevap değiştiğinde yeni açıklama güncellenir. Üst bölüm etkisi ve kısa devre adımları görülebilir. Taslak revizyonu değişmez. Dialog telefonda taşmaz.
- Doğrulama: Dört üretim/Vite Chromium koşusu görünürlük ve test senaryolarını gerçek taslakla sınadı. Üst bölüm, kısa devre, güncel cevap, klavye odağı ve 390 piksel yerleşimi doğrulandı. `pnpm verify --maxWorkers=2` ile 1.585 test, 78 PostgreSQL testi ve yerel üretim imajı geçti. Yerel denetim `@oxog/strkit@1.1.1` ve `@oxog/codeshine@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T13 — Yayın, versiyonlar, diff, geri yükleme
- [x] Durum
- Bağımlılık: P2-T03, P2-T09, P2-T13a, P2-T13b, P2-T13c, P2-T13d, P2-T13e, P2-T13f, P2-T13g, P2-T13h
- Referans: §2.10
- Dosyalar: `apps/server/src/services/forms/publish.ts`, `packages/builder-core/src/diff.ts`, `packages/builder-react/src/versions/*`
- İş: yayın denetim paneli (hata/uyarıya tıklayınca ilgili node seçilir), yayın API'si, versiyon listesi, diff görünümü, geri yükleme.
- Kabul kriterleri: Hatalı formda yayın 422 ve tüm sorunlar listelenir; `diff(a, b)` uygulanınca `a` → `b` (property test).

### P2-T13a — Düzenleyicide taslak denetimi
- [x] Durum
- Bağımlılık: P2-T03, P2-T08ad
- Referans: §2.10, `07 §4.4`, ADR 0165
- Dosyalar: builder-core taslak protokolü ve HTTP taşıması, sunucu denetim şemaları, builder-react denetim dialogu, yönetim çevirileri ve Chromium senaryosu
- İş: Kayıtlı taslağın hatalarını ve uyarılarını göster ve kullanıcıyı alanın sayfasına götür. Eski sonuçta yeniden denetim sun.
- Kabul kriterleri: Kayıtlı geçerli taslakta boş sonuç gösterilir. Gerçek hata doğru sayfadaki alanı seçer. Eşzamanlı revizyon değişimi önceki sonucu kullanımdan kaldırır. Denetim revizyonu ilerletmez.
- Doğrulama: Üretim ve Vite Chromium senaryoları iki sayfa, eşzamanlı kaydın sonucu geçersiz kılması ve hata bağlantısının alan odağını sınadı. PostgreSQL API ve HTTP taşıması dahil 11 hedef test, `pnpm verify --maxWorkers=2` ile 1.427 test geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T13b — Kayıtlı taslağı değişmez sürüm olarak yayımla
- [x] Durum
- Bağımlılık: P2-T03, P2-T13a
- Referans: §2.10, `03 §5`, `04 §12, §13`, `07 §4.4`, ADR 0168
- Dosyalar: sunucu form ve katalog servisleri, yayın API şemaları, işlem makbuzu özeti, kernel event kataloğu ve sürüm yetkisi migration'ı, PostgreSQL yayın senaryosu
- İş: Yetkili, revizyon kontrollü ve idempotent yayın API'sini ekle. Şema özeti, eklenti kilidi, güncel sürüm ve outbox olayını birlikte yaz.
- Kabul kriterleri: Hata ve yanlış revizyon yazım yapmaz. Eşzamanlı tekrar tek sürüm üretir. İkinci taslak yayını önceki sürümü korur. Alan katkısı açık eklenti listesi eksikken de kilitlenir. İzin yalnız formun çalışma alanında geçerlidir.
- Doğrulama: PostgreSQL'de tekrarlı yayın, sürüm aralığı hatası, eklenti bağımlılıkları, çalışma alanı kapsamı, değişmez kayıt ve outbox olayı sınandı. `pnpm verify --maxWorkers=2` ile 1.430, `pnpm test:db --maxWorkers=2` ile 60 test geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T13c — Düzenleyiciden kayıtlı taslağı yayımla
- [x] Durum
- Bağımlılık: P2-T13a, P2-T13b
- Referans: §2.10, `07 §4.4`, ADR 0169
- Dosyalar: builder-core yayın protokolü ve HTTP taşıması, sunucu yayın şeması, düzenleyici toolbar ve Radix dialog, yönetim çevirileri, Chromium senaryosu
- İş: Yetkiye göre yayın düğmesi göster. Kayıtlı revizyon, isteğe bağlı not, yayın sonucu ve sorun gezinmesini bağla.
- Kabul kriterleri: Yalnız yetkili form ekranında yayın eylemi görünür. Sunucu yayınlayıp yanıt kaybolursa tekrar aynı sürümü gösterir. Hatalı taslakta ilgili alan gösterilir ve yeni sürüm oluşmaz. Başarılı yayından sonra klavye odağı sürüm bildirimine geçer. Paylaşım yetkisi varsa Tab paylaşım bağlantısına ulaşır. Escape odağı yayın düğmesine döndürür.
- Doğrulama: Vite ve üretim Chromium senaryolarında gerçek yayın yanıtı kesildi, tekrar aynı sürümü döndürdü. Sorunlu alan odağı, çalışma alanı yetkisi ve 390 piksel mobil düzen sınandı. 12 hedef test ve `pnpm verify --maxWorkers=2` ile 1.432 test geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.
- Klavye doğrulaması: Vite ve üretim dağıtımında dört Chromium senaryosu yayın bildirimini, yetkiye bağlı paylaşımı ve Escape ile yayın düğmesine dönüşü sınadı. Genel doğrulamada 3.025 test geçti.

### P2-T13c1 — Arka planda tamamlanan yayın sonucunu göster

- [x] Durum
- Bağımlılık: P2-T13c
- Referans: §2.10, ADR 0169, ADR 1627
- Dosyalar: düzenleyicinin yayın penceresi ve Chromium sınaması
- Kabul kriterleri: Pencere istek beklerken kapatılabilir. Sonraki açılış yeni istek göndermeden sürümü veya alan denetimi sonucunu gösterir. Başarıda klavye odağı bildirime geçer ve izinli paylaşım bağlantısına ulaşılır. Başarı bildirimi kapatıldıktan sonra yeni açılışta boş notla yayın yapılabilir.
- Doğrulama: Düzeltme öncesi Chromium yeniden açılan pencerede yayın sonucunu bulamadı. Düzeltme sonrası 390 pikselde sonuç ve klavye odağı korundu. Paketlenmiş yönetim ve PostgreSQL provasında geciken 201 yanıtı sonrasında yalnız bir sürüm kaydedildi. Paylaşım penceresi klavyeyle açıldı.

### P2-T13c2 — Yayın incelemesini kayıtlı taslak revizyonuna bağla

- [x] Durum
- Bağımlılık: P2-T13c, P2-T13c1
- Referans: §2.10, `07 §4.4`, ADR 0169, ADR 1648
- Dosyalar: yayın penceresi, yönetim çevirileri ve Chromium sınaması
- Kabul kriterleri: Saklama özeti yayın isteğinin revizyonuyla eşleşir. Eski revizyon reddedildikten sonra yalnız güncel taslak kaydedilip eşitlendiğinde inceleme yenilenebilir. Yenileme notu korur, odağı nota döndürür ve yayın isteği göndermez. Kullanıcının sonraki açık yayını yeni revizyon ve anahtar kullanır. Kesilen istek farklı saklama ayarları ekrana gelse de özgün revizyon, özet ve anahtarla tekrar edilir.
- Doğrulama: Düzeltme öncesi iki Chromium senaryosu başarısız oldu. Sonrasında üç Chromium ve beş PostgreSQL sınaması geçti. Üretim derlemesinde form yayınlama ve paylaşım akışı gerçek PostgreSQL ve Chromium ile doğrulandı.

### P2-T13d — Yayımlanmış sürümleri listele ve oku
- [x] Durum
- Bağımlılık: P2-T13b, P2-T13c, P2-T18c
- Referans: §2.10, `07 §4.4`, ADR 0170
- Dosyalar: sürüm API şemaları, form yayın rotaları, SDK ve yönetim form ayrıntıları, PostgreSQL ve Chromium senaryoları
- İş: Sürüm listesi ve tek sürüm okumasını form kapsamına bağla. Form ayrıntılarında güncel sürüm ve geçmişi göster.
- Kabul kriterleri: Liste sürümleri en yeniden eskiye sayfalar. Salt okunur kullanıcı yayını görebilir. Başka formun veya çalışma alanının yayınları açılmaz. Mobil form ayrıntıları not ve güncel işaretini gösterir.
- Doğrulama: Gerçek PostgreSQL'de sayfalama, salt okunur erişim ve form bazlı izolasyon sınandı. Üretim ve Vite Chromium senaryosu 390 pikselde güncel sürümü ve notu doğruladı. 10 hedef test, yönetim senaryosu ve `pnpm verify --maxWorkers=2` ile 1.432 test geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T13e — Yayımlanmış sürümlerin değişikliklerini karşılaştır
- [x] Durum
- Bağımlılık: P2-T13d
- Referans: §2.10, `04 §3, §5, §6`, `07 §4.4`, ADR 0201
- Dosyalar: `packages/builder-core/src/diff.ts`, ortak karşılaştırma şeması, sürüm okuma rotası, yönetim sürüm dialogu, SDK ve testler
- İş: Alan ve sayfaları kararlı kimlikleriyle karşılaştır. Göreli sıra, ebeveyn ve değişen şema yollarını listele. Geçmişten iki sürüm seçimini Radix dialoguna bağla.
- Kabul kriterleri: Ekleme, kaldırma, düzenleme, gerçek taşıma ve ayar değişikliği ayırt edilir. Aynı sürüm boş değişiklik verir. Salt okunur oturum karşılaştırır, başka form ve kuruluş sürümleri açılmaz. Karşılaştırma taslak ve yayın verisine yazmaz.
- Doğrulama: Beş hedef test geçti. PostgreSQL senaryosu salt okunur karşılaştırmayı, form ve tenant kapsamını ve değişmeyen revizyonu doğruladı. Üretim ve Vite Chromium koşuları telefonda klavye ile sürüm seçimini ve odağın geri dönmesini sınadı. `pnpm verify --maxWorkers=2` 1.483 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T13f — Yayımlanmış form sürümlerini yan yana önizle
- [x] Durum
- Bağımlılık: P2-T13d, P2-T13e, P2-T09
- Referans: §2.10, `07 §4.4`, ADR 0259
- Dosyalar: yönetim sürüm karşılaştırması, SDK sürüm ayrıntısı, istemci modül yükleyicisi ve PostgreSQL tarayıcı senaryosu
- İş: Aynı dialogda iki kayıtlı sürümü salt okunur göster ve sayfaları bağımsız seç. Dinamik modülleri mevcut doğrulanmış kaynaktan yükle.
- Kabul kriterleri: Salt okunur oturum iki farklı yayımlanmış içeriği görür. Geniş ekranda yan yana, 390 pikselde alt alta görünür. Önizleme mevcut taslak veya yayın verisini değiştirmez.
- Doğrulama: İki Chromium/PostgreSQL koşusu salt okunur oturumu, ikinci sayfanın bağımsız seçimini, geniş ekranda yan yana dizilimi ve 390 pikselde yığılmayı sınadı. Yazma isteği oluşmadı ve taslak revizyonu aynı kaldı. `pnpm verify --maxWorkers=2` 1.619 testle geçti ve SDK API raporu temiz kaldı.

### P2-T13fa — Yan yana önizlemede yayımlanmış eklenti kilitlerini uygula

- [x] Durum
- Bağımlılık: P2-T13f
- Referans: §2.10, `07 §4.4`, ADR 0259, ADR 1591
- Dosyalar: sürüm önizlemeleri, doğrulanmış çalışma zamanı modülü yükleyicisi ve PostgreSQL tarayıcı senaryosu
- Kabul kriterleri: Tek doğrulanmış modül haritası okunur ve her kart kendi yayımlanmış eklenti kilidine uyan kayıt defterini kullanır. Gereken eski modül yoksa yalnız ilgili kart kullanılamıyor durumuna geçer. Diğer kart, yapısal fark ve kayıtlar etkilenmez.
- Doğrulama: Paketli ve Vite Chromium/PostgreSQL testleri geçti. Eski modülün yokluğu simüle edildiğinde yalnız eski kart durum gösterdi. Güncel kart salt okunur kaldı, fark listesi açıldı ve taslak revizyonu değişmedi.

### P2-T13fb — Geçici çalışma zamanı eklentisi hatasından dön

- [x] Durum
- Bağımlılık: P2-T13fa
- Referans: §2.10, `07 §4.4`, ADR 1593
- Dosyalar: yönetim çalışma zamanı modülü yükleyicisi ve PostgreSQL tarayıcı senaryosu
- Kabul kriterleri: Geçici 503 alan modül içe aktarılmaz. Yayın karşılaştırmasında tekrar deneme aynı belgede iki salt okunur önizlemeyi açar ve hiçbir kayıt yazmaz.
- Doğrulama: Paketli ve Vite Chromium/PostgreSQL koşularında geçici 503 yalnız HEAD isteğini etkiledi. Tekrar deneme aynı belgede iki salt okunur sürümü açtı, yazma isteği oluşmadı ve kayıtlı taslak revizyonu aynı kaldı. Editör, belge tasarımcısı, şablon galerisi ve betikli yanıt düzenleyicisiyle beraber dokuz tarayıcı testi geçti.

### P2-T13g — Yayımlanmış sürümden atomik taslak geri yükleme
- [x] Durum
- Bağımlılık: P2-T13b, P2-T13e, P2-T13f
- Referans: §2.1, §2.10, `07 §4.4`, ADR 0261
- Dosyalar: builder-core fark ve op uygulaması, taslak servisi, form restore rotası, kernel olayı ve testler
- İş: Seçilen sürümden tersinir fark üret. Beklenen revizyon, kayıtlı sürüm ve tenant kapsamını doğrula. Taslağa bir atomik op yaz.
- Kabul kriterleri: Diff uygulaması seçilen şemayı ve ters op önceki taslağı birebir üretir. Eşzamanlı düzenleme korunur. Aynı anahtar bir işlem yazar. Güncel yayın ve eski sürümler korunur.
- Doğrulama: Dört Node ve Chromium testi 100 tersinir şema çiftini ve eşzamanlı işlem engelini sınadı. PostgreSQL aynı idempotency anahtarının tek op ve olay yazdığını, yayımlanmış iki şemanın ve güncel yayın işaretçisinin korunduğunu doğruladı. `pnpm verify --maxWorkers=2` 1.623 testle, SDK API raporu temiz geçti.

### P2-T13h — Sürüm geçmişinden geri yükleme eylemi
- [x] Durum
- Bağımlılık: P2-T13g, P2-T13f
- Referans: §2.10, ADR 0261, ADR 0262
- Dosyalar: sürüm geçmişi, taslak geri yükleme dialogu, SDK ve Chromium senaryosu
- İş: Düzenleme yetkili kullanıcıya sürüm geçmişinden güvenli geri yükleme sun. Yayımlama ve taslak durumlarını açıkça göster.
- Kabul kriterleri: Seçilen sürüm ve beklenen revizyon gösterilir. Çakışma durumunda taslak korunur. Başarıda düzenleyici geri yüklenen taslağı gösterir.
- Doğrulama: Dört üretim ve Vite PostgreSQL senaryosu sürüm önizlemelerini, salt okunur rolü, eşzamanlı düzenleme çakışmasını, 390 piksel görünümü ve güncel yayın korunurken açılan taslağı doğruladı. `pnpm verify --maxWorkers=2` 1.623 testle, SDK API raporu temiz geçti.

### P2-T14 — Bloklar ve şablonlar
- [x] Durum
- Bağımlılık: P2-T13, P2-T14a, P2-T14b, P2-T14c, P2-T14d
- Referans: `04 §11`, `07 §4.4`
- Dosyalar: `apps/server/src/services/blocks/*`, `services/templates/*`, `packages/builder-react/src/blocks/*`, `apps/server/seeds/templates/*.json`
- İş: seçimi blok olarak kaydet, blok kütüphanesi, bloğu ekle, blok güncellemesi bildirimi ve uygulama, bloktan ayır; şablon galerisi ve şablondan form; 10 sistem şablonu (tr + en): iş başvurusu, izin talebi, masraf bildirimi, müşteri şikayeti, etkinlik kaydı, tedarikçi kaydı, iş güvenliği denetimi, satın alma talebi, memnuniyet anketi, KVKK veri sahibi başvurusu (son ikisi `locale-tr` gerektirebilir; yoksa genel sürüm).
- Kabul kriterleri: Blok güncellemesi, bağlı olan formlarda tek tıkla uygulanır ve ayrılmış olanları etkilemez.

### P2-T14a — Tenant blok kitaplığı ve sürümleri
- [x] Durum
- Bağımlılık: P2-T13
- Referans: `04 §11`, `03 §5`, `06 §3.2`, `07 §4.4`, ADR 0263
- Dosyalar: `apps/server/src/services/blocks/*`, API şeması ve rota bağlantısı, blok yapısı denetimi, çekirdek migration, Drizzle modeli ve PostgreSQL testi
- İş: Tenant kapsamlı liste, sürüm okuma, blok oluşturma, güncelleme ve arşivleme API'lerini ekle. Düzenleyici kataloğuna yalnız etkin kayıtları ekle.
- Kabul kriterleri: Yinelenen oluşturma bir blok üretir. Eşzamanlı düzenlemeden yalnız biri yeni sürüm yazar. Arşiv mevcut sürümleri korur. Aynı tenant yetkisi ve tenant izolasyonu gerçek PostgreSQL ve HTTP ile doğrulanır.
- Doğrulama: Dört hedef dosyada 18 test, `pnpm verify --maxWorkers=2` ile 1.625 test geçti. PostgreSQL eşzamanlı kayıt ve sürüm, geçersiz fragment’ın geri alınması, sayfalama, tenant izolasyonu ve arşivden sonra geçmişi sınadı. SDK API raporu temiz, motor 24.940 bayt gzip.

### P2-T14b — Düzenleyicide bloğu kaydet ve ekle
- [x] Durum
- Bağımlılık: P2-T14a
- Referans: `04 §11`, `07 §4.4`, ADR 0264
- Dosyalar: builder-core pano ve blok planı, builder-react blok dialogu, SDK, admin katalog bağlantısı ve PostgreSQL tarayıcı senaryosu
- İş: Seçimi adlandırılmış blok olarak kaydet. Kitaplıktan etkin eklenti ve tenant bloklarını ekle. Yeniden eşlenen data key'leri göster.
- Kabul kriterleri: Ekleme tek düzenleme olarak geri alınır. Yeniden eşlenen kimlikler, ifade referansları ve repeat kapsamları korunur.
- Doğrulama: 24 hedef Node ve Chromium testi repeat kapsamı, değişkenler ve pano kopyasını sınadı. Üretim ve Vite PostgreSQL senaryolarında 390 piksel dialog, arama, kaydetme, bağlı ekleme, anahtar bildirimi ve tek geri alma geçti. `pnpm verify --maxWorkers=2` 1.629 testle, SDK API raporu ve motor boyutu denetimi temiz tamamlandı.

### P2-T14c — Bağlı blokları güncelle ve ayır
- [x] Durum
- Bağımlılık: P2-T14b, P2-T14c1, P2-T14c2
- Referans: `04 §11`
- İş: Bağlı blok örnekleri için güncelleme ve ayırma eylemlerini sun.
- Kabul kriterleri: Onaylı güncelleme bir taslak işlemi üretir. Ayrılmış örnek ve yayımlanmış sürüm korunur.

### P2-T14c1 — Bağlı blok örneğini ayır
- [x] Durum
- Bağımlılık: P2-T14b
- Referans: `04 §11`, ADR 0267
- Dosyalar: builder-core blok örneği planı, builder-react denetçi, yönetim çevirileri, Node, Chromium ve PostgreSQL senaryosu
- İş: Seçili bağlı örneği görünür kıl ve tüm örnek üyelerini bir işlemle ayır. İşlemi geri alabil.
- Kabul kriterleri: Başka örnek ve özgün blok korunur. Ayrılmış düğümlerin değerleri, anahtarları ve yerleşimi değişmez. Geri alma bağlantıları geri getirir.
- Doğrulama: Node ve Chromium varyantları repeat altındaki tüm üyeleri, eski kayıtları ve ters işlemi doğruladı. Gerçek üretim ve Vite PostgreSQL senaryolarında Radix onayı, tüm örneği ayırma ve geri alma geçti. `pnpm verify --maxWorkers=2` 1.631 testle ve SDK API raporu temiz tamamlandı.

### P2-T14c2 — Blok kaynak sürümünü oluştur ve bağlı örneğe uygula
- [x] Durum
- Bağımlılık: P2-T14c1, P2-T14c2a, P2-T14c2b, P2-T14c2c
- Referans: `04 §11`, `07 §4.4`
- İş: Seçimle kitaplıkta yeni sürüm yayımla. Düzenleyici bağlı örnekte güncel sürümü gösterir ve onaylı farkı uygular.
- Kabul kriterleri: Güncelleme tek taslak düzenlemesidir. Aynı örneğin devam eden alanları, kapsama bağlı başvurular ve ayrılmış örnekler korunur.
- Tarayıcı sınaması mevcut bloğu klavyeyle seçer, seçici kapandığında odağın geri geldiğini ve blok adının dolduğunu doğrular. Tab ile kaydetme düğmesine ilerler, yeni sürüm isteğini ve kayıt mesajını denetler. Daha sonra sürümü bağlı örneğe uygular.
- Bağlı blok bilgisi ve alan metni aynı denetçide ayrı bileşenler olarak kalır. Geliştirme tarayıcı provası, blok gezinmesi ve sürüm uygulama sırasında yinelenen React anahtarı oluşmadığını denetler.

### P2-T14c2a — Onaylanan taslak revizyonunu koru
- [x] Durum
- Bağımlılık: P2-T14c1
- Referans: §2.3, `07 §4.4`, ADR 0268
- Dosyalar: işlem şeması, dönüşüm ve store, taslak servisi, Node, Chromium ve PostgreSQL senaryosu
- İş: Kullanıcı onayından gelen işlem grubu için kesin revizyon modu ekle.
- Kabul kriterleri: Aynı revizyona bağlı yarışan işlemlerden biri yazılır. Diğeri tekrarlanabilir ret alır. Hook veto edebilir. Onaylı gövde değişirse grup uygulanmaz.
- Doğrulama: 30 hedef Node ve Chromium testi yerel kuyruk, uzak yarış, kabul ve geri almayı sınadı. Gerçek HTTP ve PostgreSQL eşzamanlı yazarı, replay, hook veto ve değiştirmeyi doğruladı. `pnpm verify --maxWorkers=2` 1.633 testle ve SDK API raporu temiz geçti.

### P2-T14c2b — Bağlı örnekte sürüm geçişini planla
- [x] Durum
- Bağımlılık: P2-T14c2a
- Referans: `04 §11`, ADR 0269
- Dosyalar: şema fragment kapsama eşlemesi, builder-core güncelleme planı, Node ve Chromium kabul testleri
- İş: Bloğun yeni fragment'ını bağlı örneğe uygula. Eşleşen kaynak kimlikleriyle yerel alan kimliklerini ve anahtarları koru. Etkilenmemesi gereken form alanlarını ve ifadeleri denetle.
- Kabul kriterleri: Güncellenmiş sürümün alanları görünür. Bağlantısı kaldırılan veya bağımsız alanlara op yazılmaz. Geçersiz yerleşim veya yeni ifade hatası onayı durdurur.
- Doğrulama: 44 hedef Node ve Chromium testi korunan kimlik, çakışma, repeat içi WFX, çevredeki alan sırası, ayrılmış örnek, ters işlem ve kesin revizyon projeksiyonunu sınadı. `pnpm verify --maxWorkers=2` 1.639 testle, SDK API raporu ve motor boyutu denetimi temiz geçti.

### P2-T14c2c — Kaynak sürümünü ve güncellemeyi düzenleyiciye bağla
- [x] Durum
- Bağımlılık: P2-T14c2b
- Referans: `04 §11`, `07 §4.4`, ADR 0270
- Dosyalar: builder-react blok kitaplığı ve denetçisi, SDK ve admin bağlantısı, PostgreSQL tarayıcı senaryosu
- İş: Kitaplıkta bir blok için sonraki sürümü kaydet. Bağlı örnekte sürüm bildirimini ve onayı göster.
- Kabul kriterleri: Gerçek tarayıcı sürüm oluşturur ve bağlı örneğe uygular. Ayrılmış örnek, yayımlanmış form ve önceki blok sürümü tutulur.
- Doğrulama: Beş hedef PostgreSQL testi üretim ve Vite ortamında kaynak sürümü, eşzamanlı düzenleme onayı, bağlı örnek kimliği, ayrılmış örnek, önceki kaynak sürümü, yayımdaki form ve geri almayı sınadı. `pnpm verify --maxWorkers=2` 1.639 testle ve SDK API raporu temiz tamamlandı.

### P2-T14d — Şablon galerisi ve iki dilli başlangıç formları
- [x] Durum
- Bağımlılık: P2-T13, P2-T18b, P2-T14d1, P2-T14d2
- Referans: `04 §11`, `07 §4.4`
- İş: Sistem ve tenant şablonlarını göster ve yeni form akışına bağla. On sistem şablonunu iki dilde ekle.
- Kabul kriterleri: On şablonun iki dili ve form oluşturma akışı çalışır. Başka tenant'ın şablonu görünmez.

### P2-T14d1 — Sistem şablon verileri ve erişim
- [x] Durum
- Bağımlılık: P2-T13, P2-T18b
- Referans: `03 §5`, `04 §11`, `07 §4.4`, ADR 0265
- Dosyalar: `apps/server/seeds/templates/*.json`, şablon servisi, HTTP yolları, PostgreSQL senaryosu
- İş: On şablonun iki dilli verisini kurulumda hazırla. İzin kapsamlı galeri ve şema okuma yollarını bağla.
- Kabul kriterleri: Türkçe ve İngilizce tercihleri on farklı şablonu getirir. Kurulum tekrarı mevcut satırları korur. Aynı tenant şablonu görünür. Başka tenant kaydı okunamaz. Kayıtlı şablondan geçerli taslak oluşur.
- Doğrulama: İki hedef PostgreSQL testi eşzamanlı kurulum, 20 değişmez dil kaydı, sayfalı erişim, çalışma alanı kapsamı, tenant sınırı ve şablondan taslağı doğruladı. HTTP başlangıcı ve OpenAPI sınandı. `pnpm verify --maxWorkers=2` 1.625 testle, SDK API raporu temiz geçti.

### P2-T14d2 — Form oluştururken şablon seç ve önizle
- [x] Durum
- Bağımlılık: P2-T14d1
- Referans: `04 §11`, `07 §4.4`, `02 §7`, ADR 0266
- Dosyalar: yönetim form oluşturma ve galeri bileşenleri, ortak renderer önizlemesi, SDK, runtime import map, tarayıcı senaryosu
- İş: Şablon galerisini yeni form diyaloğuna bağla. Kullanıcı dilinde gezinme, şablon önizleme ve taslak oluşturma sun.
- Kabul kriterleri: Yetkili kullanıcı klavyeyle şablon seçip önizler ve gerçek form düzenleyicisine geçer. 390 piksel görünümü taşmaz. Boş, JSON ve çoğaltma yolları korunur.
- Doğrulama: Beş hedef PostgreSQL senaryosu üretim ve Vite şablon, filtre, sayfa, 390 piksel görünüm, yeni taslak ve sürüm önizlemelerini doğruladı. İki HTTP testi tenant runtime haritasını sınadı. `pnpm verify --maxWorkers=2` 1.629 testle ve SDK API raporu temiz geçti.

### P2-T15 — Node yorumları
- [x] Durum
- Bağımlılık: P2-T04, P2-T15a, P2-T15b, P2-T15c
- Referans: `03 §5` (comments), `07 §4.4`
- Dosyalar: `apps/server/src/services/comments/*`, `packages/builder-react/src/comments/*`
- İş: node'a/sayfaya yorum, yanıt, çözme, canvas rozeti, yorum paneli, realtime yayın, bahsetme (`@kullanıcı` → uygulama içi bildirim Faz 6'da; bu fazda sadece metin).
- Kabul kriterleri: Silinen node'un yorumları "bağlamı silindi" olarak listede kalır.
- Doğrulama: Üç alt görev çalışma alanı ve tenant izinlerini, API’yi, süreçler arası bildirimleri ve erişilebilir yorum panelini kapsadı. Silinen alanın konuşma dizisi tarayıcıda okunabilir kaldı.

### P2-T15a — Form yorumları ve çözüm API'si
- [x] Durum
- Bağımlılık: P2-T04, P2-T03
- Referans: `03 §5`, `07 §4.4`, ADR 0255
- Dosyalar: yorum HTTP şemaları, `apps/server/src/services/comments`, core yorum sorgu dizini ve outbox olayı, PostgreSQL testi
- İş: Çalışma alanı yetkili yorum okuma, yazma, yanıtlama ve çözümü ekle. Arşivlenmiş bağlamı taslağa göre belirle.
- Kabul kriterleri: Yorum satırları çalışma alanı ve tenant sınırını aşmaz. Silinen alanın yorumu kalır. Yanıtlar aynı form ve köke aittir. Aynı işlem anahtarı tek yorum kaydı ve olay üretir. Başarılı akış taslak revizyonunu değiştirmez.
- Doğrulama: Form yorumları ve migration için dokuz hedef test, iki kipte 12 protokol testi ve `pnpm verify --maxWorkers=2` ile 1.605 test geçti. PostgreSQL testi çalışma alanı ve tenant sınırını, tek işlem anahtarını, yanıtı, çözümü, sayfalamayı, silinmiş bağlamı ve taslak revizyonunu doğruladı. Yerel denetim Strkit için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T15b — Süreçler arasında yorum yenileme
- [x] Durum
- Bağımlılık: P2-T15a, P2-T04b
- Referans: §2.4, `07 §4.4`, ADR 0257
- Dosyalar: yorum kayıt servisi, realtime gateway, ortak HTTP/WebSocket taşıması, PostgreSQL testi
- İş: Yorum değişikliğini kimlikle bildir. Form erişimini teslim öncesi tekrar denetle ve istemciyi normal yorum API'sini yenilemek üzere uyar.
- Kabul kriterleri: İki ayrı API sürecindeki oturum aynı yorum güncellemesini alır. Katılınmamış forma mesaj gitmez. Mesaj yorum metni içermez. Op revizyonu ilerlemez.
- Doğrulama: İki Chromium/Node protokol koşusunda 14 test geçti. Gerçek PostgreSQL ve bağımsız iki gateway, yalnız katılmış oturumlara kimlik bildirimi, API’den içerik okuma ve değişmeyen taslak revizyonunu doğruladı. `pnpm verify --maxWorkers=2` 1.607 testle geçti. Yerel denetim Strkit için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T15c — Yorum paneli ve bağlam rozeti
- [x] Durum
- Bağımlılık: P2-T15b, P2-T08
- Referans: §2.6, `07 §4.4`, ADR 0258
- Dosyalar: `packages/builder-react/src/comments`, renderer tasarım araçları, çeviriler ve tarayıcı senaryosu
- İş: Yorumları erişilebilir panelde aç. Alan veya sayfaya kök yorum yaz, yanıtla ve çöz. Silinen bağlamı göster. Açık dizilerin rozetini tuvale bağla.
- Kabul kriterleri: Klavyeyle oluşturma, yorumdan alana gitme, yanıt ve çözüm çalışır. İkinci pencere yenileme almadan açık yorum kaydını görür. Silinen alanın yorumu panelde gezinilebilir kalır.
- Doğrulama: Üretim ve Vite PostgreSQL senaryolarında iki tarayıcı sekmesi, etiketli alan, yorum, yanıt, çözüm, doğrudan bağlama gezinme, kaldırılan bağlam ve 390 piksel görünüm doğrulandı. `pnpm verify --maxWorkers=2` 1.607 test ve üç hedef PostgreSQL testi geçti.

### P2-T16 — AI gateway ve sağlayıcılar
- [x] Durum
- Bağımlılık: Faz 1, P2-T16a, P2-T16b, P2-T16c, P2-T16d
- Referans: §2.11, `03 §8`
- Dosyalar: `apps/server/src/services/ai/{gateway,pricing,quota,usage}.ts`, `plugins/ai-openai/*`, `plugins/ai-anthropic/*`
- İş: gateway, sağlayıcı registry'si, streaming normalizasyonu (metin, tool call, usage), kota ve kullanım kaydı, tenant AI ayar ekranı (sağlayıcı, model, anahtar — sır olarak), bağlantı testi düğmesi.
- Kabul kriterleri: Sahte sağlayıcıyla (test eklentisi) streaming, tool call ve kota aşımı testleri; gerçek sağlayıcılar için kayıtlı yanıt (fixture) testleri.

### P2-T16a — Tenant sağlayıcısı ve ortak AI akışı
- [x] Durum
- Bağımlılık: Faz 1
- Referans: §2.11, `06 §4`, `phase-5-ai §2.1`, ADR 0271
- Dosyalar: Eklenti sağlayıcı kaydı ve AI gateway, sahte sağlayıcı senaryosu
- İş: Etkin sağlayıcıyı seç, config'i vld ile doğrula, çağrı hazırlığı ve rezervasyon arayüzünü çalıştır. Metin, araç, usage ve bitiş parçalarını ortak akışa bağla.
- Kabul kriterleri: Etkin olmayan provider çağrılmaz. Kota reddi sağlayıcıya ulaşmaz. Hata, bitiş ve erken tüketici ayrılışı rezervasyonu bir kez sonuçlandırır.
- Doğrulama: 12 hedef test tenant etkinliği, config şeması, metin, parçalı tool call, birikimli usage, kota reddi, kesilme ve tek hesaplaşmayı ağ erişimsiz doğruladı. `pnpm verify --maxWorkers=2` 1.646 testle ve SDK API raporu temiz geçti.

### P2-T16b — Postgres AI kota ve maliyet kaydı
- [x] Durum
- Bağımlılık: P2-T16a, P2-T16b1, P2-T16b2, P2-T16b3
- Referans: §2.11, `03 §8`
- İş: Plan kotası, eşzamanlı rezervasyon, kullanım ve model fiyatı. Etkin tenant ayarı ve sağlayıcı sırlarını bağla.
- Kabul kriterleri: Eşzamanlı istekler kotayı aşamaz. Kullanım maliyeti tenant'a yazılır. Gizli anahtar ve prompt kullanım kaydında yer almaz.

### P2-T16b1 — Atomik token kotası ve kullanım makbuzu
- [x] Durum
- Bağımlılık: P2-T16a
- Referans: §2.11, `03 §8`, ADR 0273
- Dosyalar: kota ve kullanım servisi, çekirdek migration, Drizzle modeli, RLS ve PostgreSQL testi
- İş: UTC ayı ve tenant bazında token rezervasyonu yap. Sağlayıcı sonucunu tek makbuzla uzlaştır ve maliyet hesapla.
- Kabul kriterleri: Aynı tenant'ta yarışan rezervasyonlar plan sınırını aşmaz. Tekrar sonuçlandırma sayacı değiştirmez. Ay ve tenant sınırı, izin ve maliyet doğrulanır.
- Doğrulama: PostgreSQL üzerinde eşzamanlı rezervasyon, tek sonuçlandırma, UTC ay sınırı, tenant RLS ve mikro USD maliyeti geçti. `pnpm verify --maxWorkers=2` ile 1.646 test ve SDK API denetimi geçti.

### P2-T16b2 — Etkin AI hedefi, şifreli sır ve istek hook'u
- [x] Durum
- Bağımlılık: P2-T16b1
- Referans: §2.11, `03 §8`, ADR 0276
- Dosyalar: Sunucu AI seçim ve hazırlık servisi, PostgreSQL entegrasyonu
- İş: Tenant AI ayarındaki etkin katkı, model, sağlayıcı config ve şifreli sırla gateway'i çalıştır. İsteği kota ayırmadan önce doğrula ve istek hook'unu uygula.
- Kabul kriterleri: Etkin tenant seçimi, gizli anahtar ve kota aynı çalışma yolunda uygulanır. Hook izinli istek alanlarını değiştirir. Kullanım kaydı prompt ve anahtar içermez.
- Doğrulama: İki PostgreSQL senaryosu geçti. Tenant seçimi, şifreli sır, istek hook'u, varsayılan çıktı sınırı ve kullanımdan fiyat hesaplama doğrulandı. `pnpm verify --maxWorkers=2` ile 1.646 test ve SDK API denetimi geçti.

### P2-T16b3 — Model fiyat kataloğu ve yedek model
- [x] Durum
- Bağımlılık: P2-T16b2, P2-T16b3a, P2-T16b3b
- Referans: §2.11, `03 §8`
- İş: Platform model fiyatlarını yükle ve yönetimden güncelle. Etkin sağlayıcı için isteğe bağlı yedek model denemesini bağla.
- Kabul kriterleri: Fiyat kaynağı yönetilebilir ve muhasebe gerçek kullanılan modeli gösterir. Çıktı kullanıcıya ulaştıktan sonra ikinci deneme başlatılmaz.

### P2-T16b3a — Çıktıdan önce yedek model denemesi
- [x] Durum
- Bağımlılık: P2-T16b2
- Referans: §2.11, ADR 0280
- Dosyalar: AI gateway, tenant model seçimi ve gateway testleri
- İş: Gerekirse tek bir yedek model dene. Birincil ve yedek model için rezervasyonu ve kullanımı ayrı işle.
- Kabul kriterleri: İptal, kota hatası ve istemciye çıkan metin veya araç parçasından sonra ek çağrı oluşmaz.
- Doğrulama: Dokuz gateway testi, `pnpm verify --maxWorkers=2` ile 1.653 test ve SDK API denetimi geçti. Ayrı model rezervasyonu, kullanım, üretim sonrası hata, iptal ve yedek kota sınırı doğrulandı.

### P2-T16b3b — Platform model fiyat kataloğu
- [x] Durum
- Bağımlılık: P2-T16b2, P2-T16b3b1, P2-T16b3b2
- Referans: §2.11, `03 §8`
- İş: Model fiyatlarını başlangıç kataloğu ve platform düzenlemesiyle canlı kota yoluna bağla.
- Kabul kriterleri: Yalnız yetkili platform kullanıcısı fiyatı değiştirebilir. Mevcut makbuzlar fiyat değişikliğinden etkilenmeden, yeni çağrılar yeni fiyatla sonuçlanır.

### P2-T16b3b1 — Platform fiyat verisi ve API
- [x] Durum
- Bağımlılık: P2-T16b2
- Referans: §2.11, `03 §8`, `07 §4.3`, ADR 0281
- Dosyalar: Fiyat kaynağı, çekirdek migration, kota, platform API ve PostgreSQL testi
- İş: Varsayılan fiyat verisi ile platform değişikliğini birleştir. Platform oturumu ve ETag ile güncelle. Rezervasyona geçerli fiyatı bağla.
- Kabul kriterleri: Fiyatı yalnız platform yetkilisi değiştirebilir. Mevcut rezervasyon ve sonuçlanan makbuz önceki tarifeyle kalır.
- Doğrulama: Üç PostgreSQL senaryosu geçti. Platform yetkisi, uygulama rolü izinleri, eski ETag, fiyat olayı ve ayrı rezervasyon tarifeleri sınandı. `pnpm verify --maxWorkers=2` ile 1.650 test ve SDK API denetimi geçti.

### P2-T16b3b2 — Platformda model fiyatlarını düzenle
- [x] Durum
- Bağımlılık: P2-T16b3b1
- Referans: `07 §4.3`, ADR 0281
- Dosyalar: Platform fiyat sayfası, SDK istemcisi, çeviriler ve Chromium senaryosu
- İş: Platform yöneticisi model fiyat kaydını, kaynağını ve maliyet birimini görür ve düzenler.
- Kabul kriterleri: Form ondalık tutarı kayıp olmadan mikro USD'ye çevirir. Çakışmada güncel tarifeyi yeniler ve tekrar onay ister.
- Doğrulama: Üretim PostgreSQL ve Chromium senaryosu geçti. Referans fiyat, eşzamanlı güncelleme, yazılan tutarların korunması, altı ondalık basamak, denetim olayı ve odak dönüşü sınandı. `pnpm verify --maxWorkers=2` ile 1.658 test ve SDK API denetimi geçti.

### P2-T16c — OpenAI uyumlu ve Anthropic sağlayıcıları
- [x] Durum
- Bağımlılık: P2-T16a, P2-T16c1, P2-T16c2, P2-T16c3
- Referans: §2.11, `06 §4`
- İş: Belirtilen sağlayıcıları tanımlı eklenti ve ağ izinleriyle ekle. Metin, tool call ve usage protokollerini normalize et.
- Kabul kriterleri: Kayıtlı streaming ve hata yanıtları gerçek istemci koduyla sınanır.

### P2-T16c1 — Sınırlı eklenti yanıt akışı
- [x] Durum
- Bağımlılık: P2-T16a
- Referans: `02 §8`, `06 §4`, ADR 0274
- Dosyalar: SDK ağ cephesi, kernel güvenli HTTP ve kabul testleri
- İş: Ağ cephesinden izinli akış yanıtlarını taşı. Bayt sınırını, zaman aşımını ve isteğin iptalini gövde okunurken uygula.
- Kabul kriterleri: İlk parça sunucu gövdeyi bitirmeden okunur. Kaynak bayt sınırı, süre ve iptalde kapanır. Yönlendirme ve genel adres denetimi sürer.
- Doğrulama: İlk parçanın zamanında alınması, gövde ve başlık sınırı, iptal ve ağ hataları dahil 12 hedef test geçti. `pnpm verify --maxWorkers=2` ile 1.650 test ve SDK API denetimi geçti.

### P2-T16c2 — OpenAI uyumlu sağlayıcı
- [x] Durum
- Bağımlılık: P2-T16c1
- Referans: §2.11, `06 §4`, ADR 0278
- Dosyalar: ai-openai eklentisi, ortak SDK olay okuyucu, paket ve dağıtım bildirimi, protokol testleri
- İş: Eklenti ağ cephesiyle uyumlu Chat Completions uçlarını ve model listesini kullan. Metin, araç, kullanım ve tamamlanmayı normalize et.
- Kabul kriterleri: Akış ve tek yanıt, bölünmüş araç argümanları, sağlayıcı hataları ve iptal fikstürleri geçer.
- Doğrulama: Altı hedef test, paket conformance, dondurulmuş kurulum, SDK API denetimi ve `pnpm verify --maxWorkers=2` ile 1.655 test geçti. Girdi ve çıktı fikstürleri gerçek sağlayıcı ayrıştırıcısını kullandı.

### P2-T16c3 — Anthropic sağlayıcısı
- [x] Durum
- Bağımlılık: P2-T16c1, P2-T16c2
- Referans: §2.11, `06 §4`, ADR 0282
- Dosyalar: ai-anthropic eklentisi, paket ve dağıtım bildirimi, protokol testleri
- İş: Eklenti ağ cephesiyle Messages ve model uçlarını kullan. Metin, araç, kullanım ve tamamlanmayı normalize et.
- Kabul kriterleri: Akış ve tek yanıt, bölünmüş araç argümanları, sağlayıcı hataları ve iptal fikstürleri geçer.
- Doğrulama: Üç protokol testi, eklenti conformance, SDK API denetimi ve `pnpm verify --maxWorkers=2` ile 1.658 test geçti. Esnek model sayfalama, görsel ve araç girdisi, bölünmüş yanıt, kullanım ve güvenli hata aktarma sınandı.

### P2-T16d — Kuruluş AI ayarları ve bağlantı denetimi
- [x] Durum
- Bağımlılık: P2-T16b, P2-T16c, P2-T16d1, P2-T16d2, P2-T16d3
- Referans: §2.11, `07 §4.8`
- İş: Yetkili kuruluş kullanıcısı sağlayıcıyı, modeli ve sırrı seçer. Bağlantı ve kota durumunu görür.
- Kabul kriterleri: Sır sonradan okunamaz. Bağlantı denetimi ve akış seçilen etkin sağlayıcıyı kullanır.

### P2-T16d1 — Kuruluş AI seçimi, sır ve kota görünümü
- [x] Durum
- Bağımlılık: P2-T16b2, P2-T16b3a, P2-T16b3b1, P2-T16c
- Referans: §2.11, `07 §4.8`, ADR 0284
- Dosyalar: Tenant AI ayarları ve kota API'si, şema, PostgreSQL testi
- İş: Seçili ve kurulabilir sağlayıcıları, anahtar durumunu ve aylık kullanımı oku. Güncel ETag ile etkin modele geç veya seçimi kapat.
- Kabul kriterleri: Yalnız izinli oturum seçim yapar. Bildirilmiş sağlayıcı sırrı ve seçim atomik kaydedilir. Yanıtta sır değeri bulunmaz.
- Doğrulama: Üç PostgreSQL senaryosu geçti. Etkinlik, oturum ve anahtar izni, ETag, UTC kotası, anahtar gizliliği ve seçim kapatma sınandı. `pnpm verify --maxWorkers=2` ile 1.661 test, SDK API denetimi ve iki sağlayıcı conformance denetimi geçti.

### P2-T16d2 — Kayıtlı sağlayıcı bağlantısını denetle
- [x] Durum
- Bağımlılık: P2-T16d1
- Referans: §2.11, `07 §4.8`, ADR 0284
- Dosyalar: Gateway sağlayıcı çözümü, SDK ve sağlayıcı ağ sinyali, bağlantı API ve PostgreSQL testi
- İş: Yetkili kullanıcı seçili sağlayıcının model listesini gerçek ayarla denetler.
- Kabul kriterleri: Denetim model üretim isteği açmaz. Sağlayıcı hatası sır ve yanıt gövdesi olmadan döner.
- Doğrulama: İki PostgreSQL senaryosu geçti. Gerçek kayıtlı sırla model listesi, başarısız sağlayıcı, istemci iptali ve rezervasyon oluşmaması sınandı. `pnpm verify --maxWorkers=2` ile 1.661 test ve SDK API denetimi geçti.

### P2-T16d3 — Kuruluş AI yönetim arayüzü
- [x] Durum
- Bağımlılık: P2-T16d1, P2-T16d2
- Referans: §2.11, `07 §4.8`, ADR 0284
- Dosyalar: Kuruluş AI ayar sayfası, SDK istemcisi, çeviriler ve Chromium senaryosu
- İş: Sağlayıcıyı seç, modele geç, anahtarı gir ve bağlantıyı denetle. Durum ve kullanımı aynı ekranda göster.
- Kabul kriterleri: Yetkili kullanıcı sırrı yeniden görmeden kaydedebilir. Aylık kota, bağlantı ve gerekli eklenti durumu okunabilir.
- Doğrulama: Gerçek Chromium ve PostgreSQL senaryosu 390 pikselde kuruluş ayarlarını, kayıtlı anahtarın gizli kalmasını, bağlantı listesini, kotayı ve ETag çakışması sonrası yazılan değerleri doğruladı. `pnpm verify --maxWorkers=2` ile 1.661 test ve SDK API denetimi geçti.


### P2-T17 — Builder AI
- [x] Durum
- Bağımlılık: P2-T16, P2-T13, P2-T17a, P2-T17b, P2-T17c, P2-T17d, P2-T17e, P2-T17f, P2-T17g
- Referans: §2.12
- Dosyalar: `packages/builder-core/src/ai/{context,tool-schema,temp-ids}.ts`, `apps/server/src/services/ai/builder-loop.ts`, `apps/admin/src/pages/forms/ai-generation.tsx`, `packages/builder-react/src/ai/{edit-command,chat,ghost-review,draft-review}.tsx`
- İş: `describeForm`, tip kataloğu bağlamı, `propose_changes` aracı, geçici id eşleme, doğrulama döngüsü, SSE uçları, sıfırdan üretim, Cmd+K, sohbet, hayalet inceleme ve op bazında kabul.
- Kabul kriterleri: 30 komutluk eval seti (`apps/server/test/ai-evals/builder/*.json`: istek + beklenen özellikler, ör. "evliyse eş adı sorulsun" → `spouse_name` alanı + doğru `visible` ifadesi). Referans modelde ilk denemede geçerli çıktı oranı ≥ %80, 3 deneme içinde ≥ %95; sonuçlar CI artefaktı olarak raporlanır (CI'yı kırmaz, eşik altı uyarı).

### P2-T17a — Etkin katalog ve form istem bağlamı
- [x] Durum
- Bağımlılık: P2-T16, P2-T13
- Referans: §2.12, `04 §2, §6`, `05 §9`, `06 §3`, ADR 0286
- Dosyalar: builder-core form metni, sunucu etkin katalog bağlamı ve testler
- İş: Seçili dilde form başlığını ve şemayı anlat. Fokus halinde WFX'in gerçekten çözdüğü alan ve değişken bağımlılıklarına göre ayrıntıyı daralt. Etkin alan, fonksiyon ve doğrulayıcıları istemde kullanılabilir biçimde anlat.
- Kabul kriterleri: Sayfa ve düğüm sırası korunur. İstenmeyen komşu, tekrardaki aynı isimli alan ve etkin olmayan eklenti katkıları kataloğa girmez. Alan açıklaması, VLD prop özeti ve fonksiyon imzası etkin katalogdan gelir.
- Doğrulama: Node ve Chromium sıra, yerelleştirme, tekrardaki doğru kapsam, dolaylı bağımlılık ve komşu ayrıntılarının dışarıda kalmasını sınadı. Sunucu testi etkin katalog açıklamaları ve atıl katkıları sınadı. `pnpm verify --maxWorkers=2` ile 1.666 test ve SDK API denetimi geçti.


### P2-T17b — Öneri aracı ve geçici kimlikler
- [x] Durum
- Bağımlılık: P2-T17a
- Referans: §2.12, ADR 0134, ADR 0288
- Dosyalar: builder-core ortak işlem şekilleri, AI araç şeması, kimlik çözümleme ve testler
- İş: Op şemasından araç şemasını üret. İşlemde yeni düğüm ve sayfa kimliklerini ve yapısal başvuruları denetleyip çöz.
- Kabul kriterleri: Araç JSON Schema'sı gerçek Op seçeneklerini ve geçici kimlikleri gösterir. Yeni bölüm, çocuk ve sayfa kimlikleri normal Op'a eşlenir. Bozuk şekil veya kimlik öneri üretmez. Metin ve WFX aynen korunur.
- Doğrulama: Node ve Chromium üç senaryoda gerçek Op dallarını, geçici kimlikleri, yinelenen ve eksik başvuruları ve korunmuş WFX kaynaklarını sınadı. Tekrarlayan JSON Schema parçalarıyla araç şeması 14.748 bayta indi. Derlenmiş yönetim JavaScript’i araç şemasını içermedi. `pnpm verify --maxWorkers=2` ile 1.672 test ve SDK API denetimi geçti.


### P2-T17c — Öneri doğrulaması ve SSE
- [x] Durum
- Bağımlılık: P2-T17b, P2-T17c1, P2-T17c2
- Referans: §2.12, `07 §4.8`, ADR 0271
- İş: Kota denetimli öneriyi kopyada doğrula. İzinli üretim, düzenleme ve sohbet istemlerini sunucu taslağıyla akıt. İptal ve hata durumlarını ilet.


### P2-T17c1 — Öneriyi taslak kopyasında doğrula
- [x] Durum
- Bağımlılık: P2-T17b
- Referans: §2.12, ADR 0271, ADR 0289
- Dosyalar: Sunucu builder AI doğrulama döngüsü ve deterministik sağlayıcı testleri
- İş: Sağlayıcı metnini ve araç parçalarını tüket. VLD, Op ve WFX hatalarını en fazla üç denemede gider. Geçerli öneriyi taslak kopyası ve kaynak revizyonlu işlemle ilet.
- Kabul kriterleri: Bozuk şekil ile yanlış WFX sağlayıcıya geri bildirilir. Başarılı öneri asıl taslağa yazılmaz. Üç geçersiz sonuç sonlanır. Sohbet metni değişiklik olmadan akabilir ve iptal tekrar çağrısını keser.
- Doğrulama: Beş deterministik sağlayıcı testi VLD ve WFX düzeltmesini, bozuk JSON ve Op reddini, üçüncü denemeyi, kopyayı, etkin olmayan tipi, salt sohbeti ve iptali sınadı. `pnpm verify --maxWorkers=2` ile 1.677 test ve SDK API denetimi geçti.


### P2-T17c2 — İzinli HTTP öneri akışları
- [x] Durum
- Bağımlılık: P2-T17c1
- Referans: §2.12, `07 §4.8`, ADR 0072, ADR 0290
- Dosyalar: HTTP rotaları ve SSE sözleşmesi, kuruluş SDK kapsamı ve PostgreSQL/HTTP senaryosu
- İş: Üretim, düzenleme ve sohbet uçlarını izin, sunucu taslağı, istek iptali ve tenant kotasına bağla.
- Kabul kriterleri: Yabancı form ve izinsiz alan çağrısı sağlayıcıya gitmez. Üç uç akış verir. Taslak revizyonu öneri üretirken değişmez.
- Doğrulama: Gerçek HTTP ve PostgreSQL üç rotayı, yabancı form reddini, kota reddini, iptalden sonra kullanım durumunu, yazısız öneriyi ve OpenAPI akış türünü sınadı. Yönetim AI ayar senaryosu ve SDK kuruluş başlığı denetimi geçti. `pnpm verify --maxWorkers=2` ile 1.678 test ve SDK API denetimi geçti.


### P2-T17d — İstemden yeni form
- [x] Durum
- Bağımlılık: P2-T17c, P2-T17d1, P2-T17d2
- Referans: §2.12, `07 §4.4, §4.8`
- İş: Galeriden istemli üretim, dil ve mod seçimi, önizleme ve kullanıcının onayıyla kaydetme.


### P2-T17d1 — Üretim önerisini atomik kaydet
- [x] Durum
- Bağımlılık: P2-T17c
- Referans: §2.12, `07 §4.4, §4.8`, ADR 0291
- Dosyalar: Üretim sonucu ve form kaynak şeması, normal form oluşturma ve taslak kaydı, PostgreSQL/HTTP testi
- İş: Kaydetme isteği onaylanan AI işlemini ve başlangıç taslağını taşır. Yetkiyi, katalog ve hook sonucunu denetle. Formu ve işlem geçmişini tek transaction ile aç.
- Kabul kriterleri: Onaydan önce satır yok. Önizleme ile kaydedilen taslak eşit. Bozuk veya değişmiş öneride kayıt yok. Aynı anahtarla tekrar tek form döndürür.
- Doğrulama: İki gerçek PostgreSQL/HTTP senaryosu normal oluşturmayı, yetki ve hook reddini, sıfır yarım kaydı, önizlemeyle aynı taslağı, ters op ve makbuzu doğruladı. Eşzamanlı aynı onay tek form üretti. `pnpm verify --maxWorkers=2` ile 1.678 test ve SDK API denetimi geçti.


### P2-T17d2 — AI ile form oluşturma dialogu
- [x] Durum
- Bağımlılık: P2-T17d1
- Referans: §2.12, `07 §4.4, §4.8`, ADR 0291, ADR 0292
- Dosyalar: Yeni form dialogu, ortak AI SSE okuyucusu, yönetim SDK’sı, yerelleştirme ve Chromium senaryosu
- İş: Yeni formda AI kaynağı, istem, dil ve mod seçimi, iptal edilebilir hazırlık, gerçek form önizlemesi ve açık onay.
- Kabul kriterleri: Masaüstü ve 390 pikselde form akıcı biçimde oluşturulur. Kullanıcı önizlemede formu görür ve onaydan sonra editöre geçer.
- Doğrulama: Beş üretim/Vite Chromium koşusu AI önerisini ve iptali, 390 piksel önizlemeyi, onaydan sonra gerçek PostgreSQL kaydını, editöre geçişi, şablon galerisini ve editör açılışını sınadı. AI dialogu editör JS parçasını yüklemez. `pnpm verify --maxWorkers=2` ile 1.680 test ve SDK API denetimi geçti.


### P2-T17d3 — AI form düzenlerini görünür seçim grubunda göster
- [x] Durum
- Bağımlılık: P2-T17d2
- Referans: §2.12, `07 §4.8`, ADR 0292, ADR 1529
- Dosyalar: AI oluşturma görünümü ve PostgreSQL/Chromium editör provası
- Kabul kriterleri: 390 pikselde iki sayfa düzeni ve seçili olan görünür. Dil seçimi tamamlanınca Tab seçili düzene geçer, ok tuşu diğer düzeni seçer. Üretim isteği seçilen dil ve düzeni taşır. Mevcut iptal, önizleme ve taslak kaydı provasına devam edilir.
- Doğrulama: Eski üretim ekranında yeni görünür seçim denetimi başarısız oldu. Üretim ve Vite Chromium provaları 390 pikselde klavye seçimini, Türkçe adımlı form isteğini, akış iptalini, önizlemeyi ve gerçek PostgreSQL taslak kaydını tamamladı. Gerçek PostgreSQL ve Chromium ile editörün birinci CI parçasındaki 26 senaryo yerelde geçti.

### P2-T17e — Düzenleyicide AI komutu ve öneri inceleme
- [x] Durum
- Bağımlılık: P2-T17c, P2-T17e1, P2-T17e2, P2-T17e3
- Referans: §2.12, `07 §4.8`
- İş: Seçimden komut ver. Eklenen, kaldırılan ve değişen alanları incele. İşlem bazında kabul, geri alma ve revizyon çakışmasını yönet.

### P2-T17e1 — Onaylanan öneriyi kendi revizyonundan gönder
- [x] Durum
- Bağımlılık: P2-T17c, P2-T17d2
- Referans: §2.12, `07 §4.4, §4.8`, ADR 0143, ADR 0293
- Dosyalar: Builder store, testler ve düzenleme önerisinin kaynak şeması
- İş: Onaylanan AI işlemi kendi revizyonuyla normal taslak kuyruğundan gider. Sunucu rebase eder. İstemci makbuzdan sonra şemayı ve geri alma geçmişini günceller.
- Kabul kriterleri: Uzak geçmiş okunurken onay bekleyebilir. Eski revizyon taşınır. Silinen hedef işlemin kimliğiyle reddedilir. Onaylı işlem geri alınır ve sıradaki yerel düzenleme korunur.
- Doğrulama: Node ve Chromium, ilk uzak okuma sürerken onayı, kaynak revizyonu, yerel işlemin kuyruğunu, gerçek geri almayı ve silinen hedefin makbuz reddini sınadı. PostgreSQL/HTTP kaynak şemasını doğruladı. `pnpm verify --maxWorkers=2` ile 1.684 test ve SDK API denetimi geçti.


### P2-T17e2 — Seçilen öneriyi görsel olarak incele
- [x] Durum
- Bağımlılık: P2-T17e1, P2-T17e2a, P2-T17e2b
- Referans: §2.12, `04 §6`, ADR 0293, ADR 0294
- İş: Seçilen işlemlerin geçerli taslağını hesapla. Eklenen, değişen ve kaldırılan alanları ayırt eden önizleme ile işlem bazında seçim sun.

### P2-T17e2a — Öneri farkı ve alan vurguları
- [x] Durum
- Bağımlılık: P2-T17e1
- Referans: §2.12, `04 §6`, ADR 0294
- Dosyalar: Builder core önizleme hesabı, renderer tasarım vurguları, çeviriler ve Node/Chromium testleri
- İş: Seçili ops kaynak şemada sırayla uygulanır ve WFX denetlenir. Eklenen, değişen ve kaldırılan alanlar kaynak ve sonuçta uygun vurguyu alır.
- Kabul kriterleri: Bağımlı ve hatalı seçim kabul edilemez. Geçerli seçim iki görünümde doğru değişikliği ve alan etiketlerini gösterir.
- Doğrulama: Node ve Chromium seçili işlemleri, bağımlılık hatalarını ve alan işaretlerini sınadı. `pnpm verify --maxWorkers=2` ile 1.691 test ve SDK API denetimi geçti.

### P2-T17e2b — İşlem bazında öneri inceleme bileşeni
- [x] Durum
- Bağımlılık: P2-T17e2a
- Referans: §2.12, ADR 0294
- Dosyalar: `packages/builder-react/src/ai/ghost-review*`, yönetim çevirileri ve Chromium bileşen testi için bağımlılık kuralı
- İş: İşlemleri açıp kapatan, kaynak ve öneri görünümünü değiştiren erişilebilir inceleme bileşeni oluştur.
- Kabul kriterleri: Klavyeyle değiştirilen seçim önizlemeyi günceller. Geçersiz seçimde ilgili işlemin hatası görünür ve onay devre dışı kalır. Onay yalnızca seçilen işlemleri kaynak revizyonuyla gönderir. Salt okunur incelemede onay görünmez.
- Doğrulama: İki Chromium bileşen testi klavye seçimini, alan işaretlerini, bağımlılık hatasını, mobil genişliği ve seçili onayı sınadı. `pnpm verify --maxWorkers=2` ile 1.693 test ve SDK API denetimi geçti. T17e2a revizyonuna sabitlenen PostgreSQL koşusunda 128 test geçti.

### P2-T17e3 — Düzenleyicide komut ve onay akışı
- [x] Durum
- Bağımlılık: P2-T17e2
- Referans: §2.12, `07 §4.8`, ADR 0293, ADR 0295
- Dosyalar: Builder AI komut penceresi, araç çubuğu, taslak makbuzu, yönetim rotası ve SDK, Chromium/PostgreSQL testleri
- İş: Cmd/Ctrl+K ve görünür düğmeyi izinli akışa bağla. Kullanıcı seçimini sunucu önerisiyle inceleyip kabul edebilsin.
- Kabul kriterleri: İptal ve inceleme taslağa yazmaz. Başka editörün kaldırdığı hedef reddedilir, kalan seçili işlemler eski kaynak revizyonundan uygulanır ve geri alınır. Küçük ekranda komut ve sonuç taşmaz.
- Doğrulama: Üretim ve Vite Chromium koşuları, 390 pikselde düzenleme komutu, iptal, sağlayıcı durumu, çakışma, kısmi onay, PostgreSQL makbuzu ve geri alma senaryolarını geçti. Beş hedef Chromium senaryosu ve `pnpm verify --maxWorkers=2` ile 1.696 test geçti. SDK API raporu temiz. Engine ESM gzip 24.940 B.

### P2-T17f — Düzenleyicide sohbet
- [x] Durum
- Bağımlılık: P2-T17e
- Referans: §2.12, `07 §4.8`, ADR 0295, ADR 0296
- Dosyalar: Builder AI sohbet paneli ve ortak inceleme, SDK ve yönetim rotası, Node ve Chromium/PostgreSQL testleri
- İş: Akışlı sohbet ve gerekirse aynı öneri incelemesine geçiş.
- Kabul kriterleri: Tamamlanan metin sonraki isteğin geçmişinde görünür. İptal edilen metin geçmişe girmez. Okuyucu inceleyebilir, düzenleyici onaylayabilir. 390 pikselde sohbet ve inceleme taşmaz.
- Doğrulama: Dört üretim/Vite Chromium koşusu sohbet geçmişini, akış iptalini, 390 pikselde kaydırmasız araç çubuğunu, yalnızca okuyucu için karşılaştırmayı ve PostgreSQL makbuzuyla onayı sınadı. `pnpm verify --maxWorkers=2` ile 1.697 test ve SDK API denetimi geçti. Engine ESM gzip 24.940 B.

### P2-T17g — Builder AI eval raporu
- [x] Durum
- Bağımlılık: P2-T17d, P2-T17e, P2-T17f, P2-T17g1, P2-T17g2
- Referans: §2.12, P2-T17 kabul kriterleri, ADR 0299
- İş: 30 komutun çıktı beklentilerini ve ilk ile en çok üç denemedeki başarı oranlarını raporla.

### P2-T17g1 — Otuz istem ve tekrarlanabilir değerlendirme
- [x] Durum
- Bağımlılık: P2-T17d, P2-T17e, P2-T17f
- Referans: §2.12, ADR 0299
- Dosyalar: `apps/server/test/ai-evals/builder/*.json`, sunucu değerlendirme yardımcıları ve testleri
- İş: 30 sentetik istemi form yapısı ve kural beklentileriyle denetle. Programlanmış sonuçlar gerçek öneri doğrulama döngüsünden geçsin.
- Kabul kriterleri: Başarılı öneri, düzeltme, son denemede ret ve anlamsal uyuşmazlık raporda ayırt edilir.
- Doğrulama: Otuz programlanmış komut gerçek doğrulama döngüsünden geçti. İlk deneme ve en çok üç deneme sayıları, beklenen ret ve yanlış etiket karşılaştırıldı. `pnpm verify --maxWorkers=2` ile 1.698 test ve SDK API denetimi geçti.

### P2-T17g2 — Referans sağlayıcı ölçümü ve CI artefaktı
- [x] Durum
- Bağımlılık: P2-T17g1
- Referans: §2.12, `07 §4.8`, ADR 0299
- İş: Yapılandırılmış test kuruluşundan referans sağlayıcıyı ölç ve JSON raporunu CI artefaktına al. Eksik yapılandırma veya eşik sonuçları uyarı olarak görünür.
- Dosyalar: Sunucu değerlendirme araçları, `package.json`, CI iş akışı
- Çalıştırma: `pnpm eval:builder` JSON raporunu `test-results/builder-ai-eval.json` dosyasına yazar. Başka hedef `WRONGFORM_AI_EVAL_REPORT` ile verilebilir. Test kuruluşu için `WRONGFORM_AI_EVAL_ORIGIN`, `WRONGFORM_AI_EVAL_TENANT`, `WRONGFORM_AI_EVAL_WORKSPACE` ve `WRONGFORM_AI_EVAL_KEY` kullanılır. Anahtar `tenant:read`, `ai:use` ve `forms:create` kapsamlarını taşır. Seçili sağlayıcı etkin ve model yedeği boş olmalıdır. GitHub CI değerlendirme anahtarını yalnız ana dal gönderilerinde kullanır.
- Doğrulama: Dört test programlanmış ölçümü, referans SSE biçimini, model yedeğini, model değişimini ve eksik yapılandırmayı sınadı. `pnpm eval:builder` 30 kayıtlı JSON raporu üretti. Yerel referans sağlayıcı yapılandırılmadığından gerçek model oranı ölçülmedi. `actionlint`, 1.701 genel test ve SDK API denetimi geçti.

### P2-T18 — Form listesi ve workspace gezinmesi
- [x] Durum
- Bağımlılık: P2-T03, P2-T14d, P2-T17, P2-T18a, P2-T18b, P2-T18c, P2-T18d, P2-T18e, P2-T18f, P2-T18g, P2-T18h, P2-T18i, P2-T18j, P2-T18k
- Referans: `07 §4.4`
- Dosyalar: `apps/admin/src/pages/forms/{list,create-dialog}.tsx`
- İş: workspace ağacı, form kartları/listesi (durum, son düzenleme, versiyon), arama, filtre, oluşturma (boş, şablon, JSON içe aktarma, AI), çoğaltma, arşivleme.
- Kabul kriterleri: 1.000 formlu tenant'ta liste < 300 ms (sayfalı).

### P2-T18a — Çalışma alanında form kütüphanesi
- [x] Durum
- Bağımlılık: P2-T03a
- Referans: `07 §4.4`, `02 §7`, ADR 0146
- Dosyalar: `apps/admin/src/pages/forms/list.tsx`, yönetim gezinmesi ve çevirileri, `packages/sdk-js/src/{index,schemas}.ts`, yönetim tarayıcı testi
- İş: Yetkili kullanıcıya form genel bakışını aç. Form adı ve slug araması, durum filtresi, tarih ve cursor sayfalamasını HTTP listesine bağla.
- Kabul kriterleri: Gerçek tarayıcıda kuruluşun formları görünür. Arama ve durum filtresi birlikte çalışır, temizlendiğinde liste ilk sayfaya döner. Başka kuruluşa ait veya yetkisiz formlar görünmez.
- Doğrulama: `pnpm verify` ve derleme geçti. PostgreSQL koşusundaki 56 test, kuruluş kapsamlı Chromium gezinmesini, birleşik filtreyi ve temizlemeyi doğruladı. Demo masaüstü ve 390 piksel mobil görünümünde açıldı.

### P2-T18b — Yeni boş form oluşturma
- [x] Durum
- Bağımlılık: P2-T03a, P2-T18a
- Referans: `07 §4.4`, ADR 0147
- Dosyalar: `apps/admin/src/pages/forms/{list,create-dialog}.tsx`, SDK form istemcisi, Forms API ve yönetim tarayıcı testi
- İş: Formlar sayfasındaki birincil eylemden başlıkla boş taslak oluştur. Tek yetkili hedefi seçili kullan, birden fazla hedefi adlarıyla göster.
- Kabul kriterleri: Tek hedefte klavyeyle ad girip taslak oluşturulabilir. Birden fazla hedefte yalnız yetkili seçenekler görünür. Yetkisiz oturumda eylem görünmez. Kayıt listede taslak olarak görünür. Aynı istek tekrarında ikinci kayıt oluşmaz.
- Doğrulama: `pnpm verify`, üretim derlemesi ve 56 PostgreSQL testi geçti. Chromium tek ve çok hedefi, salt okunur rolü ve yanıtı kaybolan oluşturma isteğinin tekrarını sınadı. 390 pikselde iki tema axe kontrolünden geçti.

### P2-T18c — Form ayrıntıları ve ad değiştirme
- [x] Durum
- Bağımlılık: P2-T18a, P2-T18b
- Referans: `07 §4.4`, ADR 0152
- Dosyalar: `apps/admin/src/pages/forms/{list,details}.tsx`, SDK form istemcisi, yönetim tarayıcı testi
- İş: Listeden form ayrıntılarına git. Durum, slug ve son düzenleme tarihini göster. Formun bulunduğu alanda düzenleme izni olan kullanıcı güncel revision ile form adını değiştirebilir.
- Kabul kriterleri: Form bağlantısı doğru kuruluşta çalışır. İsim değişikliği slug'ı korur. Aynı kaydın eski düzenleyicisi çakışma alır ve güncel adı yükleyebilir.
- Doğrulama: `pnpm verify`, üretim derlemesi ve 56 PostgreSQL testi geçti. Chromium gerçek iki sekmede çakışmayı, salt okunur rolü, odak ve 390 pikselde 200 karakterli başlığı doğruladı.

### P2-T18c1 — Ad çakışmasında kullanıcının yazdığını koru

- [x] Durum
- Bağımlılık: P2-T18c
- Referans: `07 §4.4`, ADR 0152 ve ADR 1307
- Dosyalar: form ayrıntısı, yönetim çevirileri, PostgreSQL/Chromium yönetim senaryosu
- Kabul kriterleri: İki sekme aynı form adını düzenlediğinde çakışan sekme, güncel adı ve ETag'i yüklerken kullanıcının metnini korur. Güncel ad görünür, odak ad alanına döner ve yazma yalnız kullanıcının yeni Kaydet eylemiyle yapılır. Yenileme hatası tekrar denenebilir. Vazgeçip düzenlemeyi yeniden açmak önceki hata durumunu sıfırlar.
- Doğrulama: Eski derlemede vazgeçip yeniden açınca çakışma eylemi ekranda kaldı. Üretim Chromium ve PostgreSQL senaryosu iki sekmede çakışmayı, kesilen yenilemenin tekrarını, korunan metni, güncel adla karşılaştırmayı, klavye odağını ve son kaydı doğruladı.

### P2-T18d — Form kütüphanesinden doğrudan düzenleyiciye geçiş
- [x] Durum
- Bağımlılık: P2-T18c, P2-T08ad
- Referans: §2.6, `07 §4.4`, ADR 0162
- Dosyalar: `apps/admin/src/pages/forms/list.tsx` ve stilleri, yönetim çevirileri, düzenleyici ve renderer stilleri, `packages/postgres/src/builder-editor.integration.test.ts`
- İş: Form listesinde ve oluşturma bildiriminde yetkiye uygun doğrudan düzenleyici bağlantısı sun. Arama, durum ve açma eylemlerini dar ekranda birlikte kullanılabilir yap.
- Kabul kriterleri: Düzenleme yetkili kullanıcı formu listeden açar. Salt okunur kullanıcı görüntüleme bağlantısı alır. Mevcut arama, filtre ve detay gezinmesi sürer.
- Doğrulama: Üretim ve Vite düzenleyici senaryoları ile yönetim senaryosu gerçek Chromium ve PostgreSQL'de geçti. `pnpm verify --maxWorkers=2` 1.421 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T18e — Düzenleyici için örnek demo taslağı
- [x] Durum
- Bağımlılık: P2-T07a4, P2-T08aj, P2-T12a, P2-T18d
- Referans: §2.6, §2.9, `07 §4.4`, ADR 0133, ADR 0177
- Dosyalar: kurulum CLI'ı ve demo seed servisi, form yazma kaydı, PostgreSQL seed senaryosu
- İş: Etkin `core-fields` 0.4.0 veya sonraki uyumlu sürümle demo kuruluşunun kök alanına iki sayfalı Türkçe örnek taslak ekle. Alan görünürlüğü, zorunluluk, saat adımı ve ızgara yerleşimini örnekle.
- Kabul kriterleri: Hazır eklenti yoksa kurulum plan ve kuruluşla tamamlanır. Uygun sürümde taslak ve `form.created` bir kez oluşur. Yeniden çalıştırma değiştirilmiş taslağın adını, slug'ını ve içeriğini korur. Kayıt yalnız demo kuruluşunda görünür ve yayımlanmaz.
- Doğrulama: Dört hedef senaryo gerçek PostgreSQL ve Chromium'da geçti. İki eşzamanlı kurulum tek taslak ve olay üretti. Canlı yerel demo mevcut kuruluşta iki sayfalı taslağı oluşturdu. `pnpm verify --maxWorkers=2` 1.438 testle geçti. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T18f — JSON dosyasından form oluştur
- [x] Durum
- Bağımlılık: P2-T03, P2-T18b, P2-T18d
- Referans: `04 §3`, `07 §4.4`, `02 §7`, ADR 0196
- Dosyalar: yönetim form oluşturma dialogu, SDK form içe aktarımı, yönetim çevirileri, Chromium senaryosu
- İş: Boş form ve yerel JSON kaynağı arasında seç. Dosyayı şema ve yapı denetiminden geçir. Yetkili çalışma alanında mevcut idempotent API ile taslağı oluştur.
- Kabul kriterleri: Hatalı dosya istek göndermez. Geçerli şemanın ayar ve sayfaları aynen kaydolur. Yanıtı kaybolan tekrar aynı taslağı döndürür. Boş formun klavye akışı sürer.
- Doğrulama: Dondurulmuş kurulum, dokuz hedef test ve `pnpm verify --maxWorkers=2` ile 1.475 test geçti. Chromium yanlış ve büyük dosyayı, kaynak değiştirirken seçimin korunmasını, kayıp yanıt tekrarını, klavye odağını ve PostgreSQL'de tek taslak kaydını sınadı. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T18g — Kayıtlı form taslağını çoğalt
- [x] Durum
- Bağımlılık: P2-T03, P2-T18c, P2-T18f
- Referans: `07 §4.4`, `04 §3`, ADR 0197
- Dosyalar: Forms API kayıtlı taslak yolu, SDK, form ayrıntısı ve oluşturma dialogu, yönetim çevirileri, PostgreSQL ve Chromium senaryosu
- İş: Form ayrıntısından yetkili hedef seçip kayıtlı şemadan yeni taslak oluştur. Kaynağın okuma ve hedefin oluşturma iznini doğrula.
- Kabul kriterleri: Kaynak içerik ve yeni kayıt ayrı düzenlenir. Başarılı tekrar tek taslak oluşturur. Aynı tenant içinde yetersiz izin ve başka tenant kaynağı kopyalamayı engeller. Yeni forma yetkiye uygun bağlantı sunulur.
- Doğrulama: `pnpm test:db --maxWorkers=2` ile 60 PostgreSQL testi ve `pnpm verify --maxWorkers=2` ile 1.475 test geçti. Eşzamanlı tekrar, iki çalışma alanı izni, başka tenant kaynağı ve Chromium'da hedef seçimi ile yeni düzenleyici bağlantısı sınandı. Yerel denetim `@oxog/strkit@1.1.1` için geçici yayın yaşı istisnasıyla çalıştı.

### P2-T18h — Formlarda çalışma alanı ağacı ve filtre
- [x] Durum
- Bağımlılık: P2-T18a, P2-T18g
- Referans: `03 §3`, `07 §4.4`, `02 §7`, ADR 0272
- Dosyalar: Forms API konum sorgusu, SDK, yönetim çalışma alanı filtresi, PostgreSQL ve Chromium senaryosu
- İş: Okunabilir etkin çalışma alanlarını ad ve görünür ebeveynle getir. Form kütüphanesinde çalışma alanı ağacını arama ve durum filtresiyle birleştir.
- Kabul kriterleri: Kapsam dışındaki konum ve üst kimlikler görünmez. Masaüstü ağacı ve mobil seçim form listesini aynı filtreyle değiştirir.
- Doğrulama: İki PostgreSQL ve Chromium senaryosu geçti. Masaüstü ağacı, 390 piksel mobil klavye seçimi, erişilemeyen üst alanın gizlenmesi ve form oluşturma konumu sınandı. `pnpm verify --maxWorkers=2` ile 1.639 test ve SDK API denetimi geçti.

### P2-T18i — Kütüphanede yayın sürümü ve form arşivi
- [x] Durum
- Bağımlılık: P2-T13, P2-T18h
- Referans: `07 §4.4`, ADR 0275
- Dosyalar: Form liste sorgusu ve yanıt şeması, SDK, yönetim form listesi ve ayrıntısı, PostgreSQL ve Chromium senaryoları
- İş: Liste kayıtlarında güncel yayın sürümünü göster. Form ayrıntısından yetkili arşiv eylemine bağlan.
- Kabul kriterleri: Sürüm numarası güncel yayını gösterir. Onaylı arşiv formu etkin listeden kaldırır. Eski ETag çakışma döndürür.
- Doğrulama: Üç PostgreSQL ve Chromium senaryosu geçti. Güncel sürüm numarası, yetkisiz ve eski ETag ile arşiv, içerik ve sürümlerin korunması ile klavye onayı sınandı. `pnpm verify --maxWorkers=2` ile 1.646 test ve SDK API denetimi geçti.

### P2-T18j — Büyük kuruluş form listesi denetimi
- [x] Durum
- Bağımlılık: P2-T18h, P2-T18i
- Referans: `07 §4.4`, ADR 0277
- Dosyalar: Form kütüphanesi PostgreSQL ve HTTP kabul testi
- İş: 1.000 kayıtlı tenant üzerinde sayfalı liste, arama ve çalışma alanı sorgusunu ölç.
- Kabul kriterleri: Gerçek PostgreSQL ve HTTP'de sayfa gecikmesi < 300 ms. Sayfalar aynı yetki ve sorgu filtrelerini korur.
- Doğrulama: 1.000 etkin form ve gerçek PostgreSQL ile 21 HTTP sayfası ölçüldü. En yavaş sayfa 59,3 ms sürdü. Erişim, filtreler ve tekrarsız cursor sırası geçti. `pnpm verify --maxWorkers=2` ile 1.650 test ve SDK API denetimi geçti.

### P2-T18j1 — Filtreli form sayfasının çalışma alanı sorgusunu azalt
- [x] Durum
- Bağımlılık: P2-T18j, P7-T13w
- Referans: `07 §4.4`, ADR 0277 ve ADR 1026
- Dosyalar: form liste rotası ve PostgreSQL HTTP kabul testi
- Kabul kriterleri: Birincilde sonuç veren filtre, çalışma alanını tek içerik sorgusunda doğrular. Boş filtre 200, bulunmayan veya arşivli çalışma alanı 404, yetkisiz çalışma alanı 403 döner. Özel veritabanında çalışma alanı etkinliği birincilde doğrulanır. 300 ms sayfa bütçesi korunur.
- CI aynı 300 ms eşiğini ayrı ve tek işçili PostgreSQL adımında ölçer.
- Altı PostgreSQL koşusunda her biri 22 HTTP sayfası ölçüldü. En yavaş sayfa 48,5 ms sürdü. Ayrı veritabanı provası birincilde arşivlenen çalışma alanını reddetti. `pnpm verify --maxWorkers=2` ile 2.899 test ve `actionlint` geçti.

### P2-T18j2 — PostgreSQL HTTP sürelerini ayrı CI koşucusunda ölç
- [x] Durum
- Bağımlılık: P2-T18j1
- Referans: `07 §4.4`, ADR 0277, ADR 1026 ve ADR 1287
- Dosyalar: `.github/workflows/ci.yml`, `packages/postgres/src/form-library-budget.integration.test.ts`
- Kabul kriterleri: Yalnız PostgreSQL başlatan bağımsız CI görevi mevcut yanıt ve form kütüphanesi süre testlerini sırayla çalıştırır. Form kütüphanesinde 300 ms eşiği ve filtre, izin, sayfalama kapsamı korunur. Ölçüm başarısız olursa ilgili filtre senaryosu ve sayfa aşaması görünür.
- Doğrulama: Temiz kaynak kopyasında migration denetimi ve 15 paket derlemesi geçti. Yerelde 12 yanıtta P95 55,6 ms ve 22 form sayfasında en yüksek süre 26,4 ms ölçüldü. [Bağımsız GitHub koşusunda](https://github.com/ersinkoc/WrongForm/actions/runs/48582178334/job/149278638959) aynı ölçümler sırasıyla 42,6 ms ve 22,7 ms oldu. `pnpm verify --maxWorkers=2` ile 3.025 test geçti.

### P2-T18k — Form kütüphanesinin geniş ve dar yerleşimini düzelt
- [x] Durum
- Bağımlılık: P2-T18h, P2-T18i
- Referans: `07 §4.4`, ADR 0285
- Dosyalar: Yönetim kütüphanesi, çalışma alanı seçicisi ve Chromium senaryosu
- İş: Çalışma alanı kontrollerini tek grid alanında tut. Geniş ekranda ağacı, dar ekranda seçiciyi göster. Dar tabloda tarihi form kimliğiyle birlikte yerleştir.
- Kabul kriterleri: 1.440 pikselde sonuç tablosu ağacın yanındaki ana alanı doldurur. 390 pikselde tek çalışma alanı kontrolü görünür ve tablo taşmaz.
- Doğrulama: Üretim PostgreSQL ve Chromium senaryosu masaüstü ve 390 piksel mobil yerleşimi doğruladı. `pnpm verify --maxWorkers=2` ile 1.661 test ve SDK API denetimi geçti. Canlı yerel önizlemede iki form Chrome 158 ile açıldı.

### P2-T18l — Form kütüphanesine dönerken filtreleri koru

- [x] Durum
- Bağımlılık: P2-T18a, P2-T18b, P2-T18d, P2-T18h
- Referans: `07 §4.4`, ADR 0146, ADR 0272 ve ADR 1306
- Dosyalar: yönetim form listesi ve PostgreSQL/Chromium yönetim senaryosu
- Kabul kriterleri: Tarayıcının Geri eylemi ve sayfa yenileme, aynı hesap ve kuruluş için uygulanmış arama, durum ve çalışma alanı filtresini geri getirir. Filtreler adres çubuğuna yazılmaz. Artık erişilemeyen çalışma alanı filtresi, tüm çalışma alanlarına dönülerek temizlenebilir. Etkin filtreden farklı bir çalışma alanında taslak oluşturulursa çalışma alanı filtresi temizlenir ve kullanıcı yetkisi dâhilindeki yeni taslağı listede görebilir.
- Doğrulama: Eski derlemede Geri eylemi arama metnini kaybetti. Üretim derlemesindeki PostgreSQL ve Chromium senaryosu Geri eylemini, yenilemeyi, 390 piksel çalışma alanı seçimini, farklı alanda oluşturulan taslağın listede görünmesini ve arşivlenmiş alandan çıkışı doğruladı.

### P2-T19 — Çıkış kapısı E2E senaryosu
- [x] Durum
- Bağımlılık: P2-T17, P2-T15, P2-T19a, P2-T19b
- Referans: §4, ADR 0300
- İş: İki kullanıcı ve programlanmış AI sağlayıcısıyla aynı formu ekle, taşı, sil, aynı alan etiketini eşzamanlı değiştir ve AI onayı sırasında silinen hedefi denetle. İki editör ve sunucu taslağı yakınsayınca formu yayımla.
- Kabul kriterleri: Her biri iki dakikalık on ardışık koşu aynı sonuca ulaşır.

### P2-T19a — İki tarayıcı ve sağlayıcı ile yakınsama senaryosu
- [x] Durum
- Bağımlılık: P2-T17, P2-T15
- Referans: §4, ADR 0300
- Dosyalar: `packages/postgres/src/builder-collab.integration.test.ts`, PostgreSQL test fixture'ları ve kök test komutu
- İş: Ayrı kullanıcı oturumlarından gerçek taslak kuyruğunu, kayıt makbuzunu ve yayını kullan.
- Kabul kriterleri: Eşzamanlı etiketler aynı kaynak revizyondan gönderilir. Öneri onaylanırken silinen hedef reddedilir, kalan seçim kabul edilir ve iki açık editör son taslaktan yayın sürümüne yakınsar.
- Doğrulama: Kısa Chromium/PostgreSQL koşusu iki farklı kullanıcı, iki aynı-revizyon etiketi, taşıma, onay sırasında silme, tek kabul edilen AI işlemi ve yayını geçti. `pnpm verify --maxWorkers=2` ile 1.701 test ve SDK API denetimi geçti.

### P2-T19b — On tam süreli yakınsama koşusu
- [x] Durum
- Bağımlılık: P2-T19a
- Referans: §4, ADR 0300
- İş: `pnpm test:collab-ai` ile iki dakikalık on yeni veritabanı ve tarayıcı koşusunu sırayla çalıştır.
- Doğrulama: `pnpm test:collab-ai` on ardışık tam koşuyu 1.222,93 saniyede tamamladı. Her koşuda iki farklı oturum aynı kayıtlı taslağa ulaştı, AI çakışması doğru çözüldü ve sürüm yayımlandı. Araç çubuğu yerleşimi değiştikten sonra kısa senaryo yeniden geçti.

## 4. Çıkış kapısı

- [x] P2-T19 senaryosu yeşil. On tam koşuda iki editör, AI onayı ve yayın doğrulandı.
- [x] P2-T02 yakınsama simülasyonu yeşil.
- [x] Bir form yayınlanıyor, versiyonlanıyor, diff'leniyor, eski versiyona geri dönülüyor. Üretim ve Vite üzerinde dört PostgreSQL/Chromium koşusu geçti.
- [x] Tüm `core-fields`, `core-display`, `core-validators` tipleri conformance'tan geçiyor. Üç etkin paketin `pnpm check` koşusu geçti.
- [x] Builder AI eval raporu üretiliyor. Yapılandırılmış bir referans sağlayıcı olduğunda gerçek model oranları aynı rapora girer.
