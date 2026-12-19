# Faz 6 — Workflow ve onay

**Büyüklük:** L · **Önkoşul:** Faz 5 çıkış kapısı · **Çıkış kapısı:** çok adımlı (seri + paralel) bir onay akışı, SLA ve eskalasyonla, e-postadan onay ve dolduran kişiye düzeltme döngüsü dahil uçtan uca çalışıyor.

## 0. Hedef

Gönderim sonrası süreçleri form merkezli bir workflow motoruyla yönetmek: görsel akış tasarımcısı, insan adımları (onay, inceleme, görev), otomatik adımlar (durum, bildirim, belge, webhook, AI sınıflandırma), kontrol adımları (koşul, paralel, birleşme, bekleme), dinamik atama, SLA, e-postadan onay ve dolduran için durum takip sayfası.

## 1. Kapsam

**Dahil:** `@wrongform/workflow-engine` (saf durum makinesi), `workflowSteps` / `workflowTriggers` registry'leri, `workflow-core-steps`, sunucu çalışma zamanı, görevler ve atama, SLA ve eskalasyon, e-posta aksiyon linkleri, uygulama içi bildirimler, görev kutusu, akış tasarımcısı ve simülasyon, takip sayfası, inbox entegrasyonu.

**Hariç:** workflow analitiği (Faz 8), BPMN içe/dışa aktarma (kapsam dışı).

## 2. Tasarım

### 2.1 Akış tanımı

```ts
type StepId = string                        // 'st_' + kısa id, tanım içinde tekil

interface WorkflowDefinition {
  version: 1
  trigger:
    | { kind: 'submission.created' }
    | { kind: 'submission.status_changed'; to?: string[] }
    | { kind: 'manual' }                     // inbox'tan elle başlatma
    | { kind: `${string}/${string}`; config: unknown }   // eklenti tetikleyicisi
  condition?: Expr                           // akış sadece bu koşulda başlar
  start: StepId
  steps: Record<StepId, Step>
  variables?: Array<{ name: string; value: Expr }>   // $run.vars.<ad>
  settings: {
    allowCancel: boolean
    tracking: { enabled: boolean; showSteps: 'none' | 'public' | 'all' }
    endStatus?: Partial<Record<RunOutcome, string>>   // akış bitince submission durumu
  }
}

interface Step {
  id: StepId
  type: `${string}/${string}`                // 'workflow-core-steps/approval'
  name: Text
  public?: boolean                           // takip sayfasında görünsün mü
  config: Record<string, unknown>            // adım tipinin configSchema'sına göre
  transitions: Transition[]
  position?: { x: number; y: number }        // tasarımcı yerleşimi
}

interface Transition {
  on: string                                 // adımın sonucu: 'approved' | 'rejected' | 'done' | 'timeout' | 'true' | 'false' | '*'
  when?: Expr                                // ek koşul
  to: StepId | '$end'
  endOutcome?: RunOutcome                    // to '$end' ise
}

type RunOutcome = 'approved' | 'rejected' | 'completed' | 'cancelled'
```

İfadeler engine ile değerlendirilir; bağlam: form değerleri (submission'ın versiyon şemasıyla), `$submission` (number, status, tags, createdAt, `ai.classification`), `$run.vars`, `$step.<stepId>.outcome|data|completedBy`.

### 2.2 Adım tipleri

```ts
interface WorkflowStepDef<C> {
  name: string; label: Text; icon: string
  category: 'human' | 'automatic' | 'control'
  configSchema: VldSchema<C>; defaultConfig: C
  outcomes: string[] | ((config: C) => string[])
  enter(ctx: StepContext<C>): Promise<StepResult>
  onTaskCompleted?(ctx: StepContext<C>, task: TaskRecord, all: TaskRecord[]): Promise<StepResult | void>
  onTimer?(ctx: StepContext<C>, timer: { name: string }): Promise<StepResult | void>
  onEvent?(ctx: StepContext<C>, evt: EventEnvelope): Promise<StepResult | void>
  validate?(config: C, def: WorkflowDefinition): SchemaIssue[]
}

type StepResult =
  | { complete: { outcome: string; data?: Record<string, unknown> } }
  | { wait: { tasks?: TaskSpec[]; timers?: Array<{ name: string; at: string }>; events?: string[] } }
  | { fork: { branches: StepId[] } }
  | { join: { mode: 'all' | 'any'; branches: StepId[] } }

interface TaskSpec {
  kind: 'approval' | 'review' | 'task'
  assignee: AssigneeSpec
  dueAt?: string
  sla?: SlaSpec; checklist?: Text[]
  title: Text; instructions?: Text
  form?: { editableKeys?: DataKey[]; requireComment?: 'never' | 'onReject' | 'always' }
  allowedDecisions: string[]                 // ['approved','rejected','changes_requested'] veya ['done']
  allowDelegate: boolean
}

type AssigneeSpec =
  | { kind: 'user'; userId: string }
  | { kind: 'role'; roleKey: string; mode: 'shared' | 'each' }      // shared: rolden biri alır; each: her üyeye ayrı görev
  | { kind: 'expr'; expr: Expr }                                     // sonuç userId veya e-posta
  | { kind: 'dataset'; datasetKey: string; keyExpr: Expr; column: string }   // ör. departman → yönetici e-postası
  | { kind: 'email'; email: string }                                 // hesabı olmayan dış onaycı
  | { kind: 'submitter' }                                            // formu dolduran (respondent_email)
```

Yanıtı güncelleyen adımlar konağın yetkili yanıt işlevini kullanır. Sorumlu ataması tek etkin kuruluşa ait hesap gerektirir. Alan değerleri topluca doğrulanır. Etiket değişikliği mevcut sırayı korur ve kaldırmayı eklemeden önce uygular. Bkz. [ADR 0730](../../adr/0730-workflow-response-step-writes.md).

Dış etkili adımlar token’a bağlı konak işlerini çağırır. Webhook gövdesi yapılandırılan ifadelerden oluşur; gövde seçilmemişse yalnız yanıt kimliği gönderilir. Sınıflandırma sonuçları bağlı form yayınından alınır. Bkz. [ADR 0731](../../adr/0731-workflow-external-step-interfaces.md).

`StepContext` ifadesi aynı akış anlık görüntüsünde değerlendirilir. Koşul bir `true` geçişinin koşulu sağlandığında `true` sonucunu seçer. Bekleme gelecekteki zamanı `resume` zamanlayıcısına verir, geçmiş veya mevcut zamanda tamamlanır. Bkz. [ADR 0728](../../adr/0728-workflow-control-step-context.md).

`workflow-core-steps` eklentisinin adımları:

| Tip | Kategori | Config (özet) | Sonuçlar |
| --- | --- | --- | --- |
| `approval` | human | `assignees: AssigneeSpec[]`, `mode: 'any' \| 'all' \| { quorum: number }`, `editableKeys`, `requireComment`, `sla?: SlaSpec`, `allowDelegate`, `allowBulk?` | `approved`, `rejected`, `changes_requested`, `timeout` |
| `review` | human | Özgün doğrulanmış e-posta alıcısına düzeltme isteği: `keys?: DataKey[]`, `message: Text`, `sla?` | `resubmitted`, `timeout` |
| `task` | human | `assignee`, `checklist: Text[]`, `sla?` | `done`, `timeout` |
| `condition` | control | — (dallar `transitions[].when` ile) | `true`, `false` |
| `parallel` | control | `branches: StepId[]` | — (dalları başlatır) |
| `join` | control | `mode: 'all' \| 'any'`, `branches: StepId[]` | `done` |
| `wait` | control | `{ duration: 'PT24H' } \| { until: Expr }` | `done` |
| `set-status` | automatic | `status: string` | `done` |
| `set-tags` | automatic | `add: string[]`, `remove: string[]` | `done` |
| `assign` | automatic | `assignee: AssigneeSpec` | `done` |
| `set-values` | automatic | `values: Record<DataKey, Expr>` | `done` |
| `notify` | automatic | `channel`, `recipients: AssigneeSpec[]`, `template`, `includePdf?` | `sent`, `failed` |
| `generate-document` | automatic | `templateId?`, `attachToSubmission: true` | `done`, `failed` |
| `webhook` | automatic | `url`, `payload?: Record<string, Expr>`, `secretRef?` | `ok`, `failed` |
| `ai-classify` | automatic | Form AI sınıflandırmasını çalıştırır | sınıf etiketleri + `failed` |

İnceleme isteği mevcut tek kullanımlık düzenleme bağlantısını kullanır. Seçim boş bırakıldığında özgün yayındaki düzenlenebilir alanlar kapsama alınır. Bağlantının en uzun geçerliliği yedi gündür. Daha erken görev son tarihi ve çalışma iptali erişimi kapatır. E-posta, kurulumda seçilmiş form bildirim kanalıyla teslim edilir.

```ts
interface SlaSpec {
  dueIn: string                              // ISO 8601 süre: 'PT48H', 'P2D'
  businessHours?: { timezone: string; days: number[]; from: 'HH:mm'; to: 'HH:mm'; holidaysDatasetKey?: string }
  remind?: Array<{ before: string }>         // 'PT4H'
  escalate?: { after: string; to: AssigneeSpec; mode: 'add' | 'reassign' }
  onTimeout: 'outcome' | 'none'              // 'outcome': adım 'timeout' sonucuyla biter
}
```

### 2.3 Tetikleyiciler

```ts
interface WorkflowTriggerDef<C> {
  name: string; label: Text; configSchema: VldSchema<C>
  events: string[]                           // dinlediği çekirdek event'ler
  match(evt: EventEnvelope, config: C): boolean
}
```

Çekirdek tetikleyiciler sunucu tarafından sağlanır (`submission.created`, `submission.status_changed`, `manual`). Bir form için birden çok yayınlanmış akış olabilir; her biri bağımsız run başlatır.

### 2.4 Saf durum makinesi (`@wrongform/workflow-engine`)

```ts
interface RunState {
  tokens: Array<{ id: string; stepId: StepId; status: 'active' | 'waiting'; enteredAt: string; branchOf?: string; branch?: StepId; join?: 'all' }>
  forks: Array<{ id: string; branches: StepId[]; parent?: { branchOf: string; branch: StepId } }>
  history: Array<{ stepId: StepId; tokenId: string; outcome: string; data?: unknown; at: string; actor?: Actor }>
  vars: Record<string, unknown>
  entries: number                             // kalıcı adım giriş sayacı
  outcome?: RunOutcome
  failure?: { code: string; stepId: StepId }
}

type RunInput =
  | { kind: 'start' }
  | { kind: 'stepResult'; tokenId: string; result: StepResult }
  | { kind: 'cancel'; actor: Actor }

type Effect =
  | { kind: 'enterStep'; tokenId: string; stepId: StepId }          // sunucu adım tipinin enter()'ını çağırır
  | { kind: 'createTasks'; tokenId: string; tasks: TaskSpec[] }
  | { kind: 'cancelTasks'; tokenId: string }
  | { kind: 'scheduleTimer'; tokenId: string; name: string; at: string }
  | { kind: 'subscribe'; tokenId: string; events: string[] }
  | { kind: 'endRun'; outcome: RunOutcome }
  | { kind: 'failRun'; code: string; stepId: StepId }

function reduce(def: WorkflowDefinition, state: RunState, input: RunInput, env: { now: string; evaluate: (expr: Expr, scope?: unknown) => unknown }): { state: RunState; effects: Effect[] }
```

- `reduce` saftır; geçiş seçimi: adım sonucu `outcome` ile `transitions` filtrelenir, `when` sırayla değerlendirilir, ilk eşleşen alınır; `'*'` yedek geçiştir. Eşleşme yoksa run `failed` (`workflow.no_transition`). Sonraki adım yeni token alır ve önceki token sonuçları etkisiz kalır. Bkz. [ADR 0725](../../adr/0725-workflow-sequential-reducer.md).
- Paralel ayrım her dal için yeni token üretir ve iç ayrımlar ebeveyn dalını saklar. `all` yalnız aynı ayrım ve birleşme adımına ulaşan dalları sayar. `any` ilgili ayrımın ve alt ayrımlarının diğer token’larını ve açık görevlerini iptal eder. Birleşme tek token ile ebeveyn dala döner. Geç kalan sonuçlar etkisizdir. Ayrımdan birleşmeden çıkmak `workflow.unjoined_branch` hatasıdır. Bkz. [ADR 0726](../../adr/0726-workflow-parallel-lineage.md).
- Sonsuz döngü koruması: bir run içinde 500 adım girişi sınırı; otomatik adımlardan oluşan ve hiçbir insan/bekleme adımı içermeyen döngüler yayın öncesi hata.

**Yayın öncesi denetimler:** ulaşılamayan adım, sonucu karşılanmamış adım (her outcome için geçiş veya `'*'`), `join`'in dalları `parallel` ile eşleşmiyor, otomatik döngü, `AssigneeSpec` ifadelerinin tip denetimi, adım tiplerinin `validate`'i.

### 2.5 Sunucu çalışma zamanı

- Oluşturma ve durum değişikliği olayları, olay zamanında yayımlanmış kuruluş ve form eşleşmelerinden çalıştırma başlatır. Olay anahtarı aynı çalışma sürümünü tekrar başlatmaz. Koşul kontrolünün sonucu, çalışma girdisi ve olay zamanı aynı işlemde kaydedilir. Bkz. [ADR 0742](../../adr/0742-workflow-trigger-run-snapshots.md).
- Her yeni girdi ve motor efekti aynı işlemde outbox'a komut yazar. pg-boss olay kimliğinden deterministik iş kimliği kullanır ve zamanlayıcıyı hedef anda çalıştırır. İşçi kuruluş ve çalışma satırını kilitler, sıradaki girdiyi saf motora verir ve efektleri aynı işlemde yazar. Bkz. [ADR 0741](../../adr/0741-workflow-durable-job-dispatch.md).
- İç adımlar yalnız etkin token ile, zamanlayıcılar yalnız bekleyen token ile eşleşince eklenti katkısı çağrılır. Sonuç kabul edildiyse iş tekrarı mevcut kaydı kullanır. Yanıt üstverisi değişikliği yalnız kaynak yanıta uygulanır, izin verilen hedefler doğrulanır ve yanıt denetim iziyle birlikte kaydedilir. Dış çağrı yapan adımlar kendi işlerine ayrılır ve sonuçları yeni girdi olarak gelir. Belge adımı mevcut özel PDF işini kuruluş, çalışma ve token başına tek istekle kullanır. Yayını yapan aktörün kaynak belge izinleri iş sırasında yeniden çözülür. Bkz. [ADR 0774](../../adr/0774-workflow-private-pdf-jobs.md). Bkz. [ADR 0743](../../adr/0743-workflow-token-work-execution.md).
- Hata: adım `enter` exception'ı → 3 kalıcı yeniden deneme (1 dk, 5 dk, 30 dk, bkz. [ADR 0744](../../adr/0744-workflow-step-attempts.md)) → run `failed`, akış sahiplerine bildirim, inbox'ta "yeniden dene" (o adımdan). Tek etkin adımda kalıcı iş istisnasından sonra yeni token ile yeniden girilir. Bkz. [ADR 0763](../../adr/0763-workflow-failed-step-retry.md).
- Akış versiyonu: run başladığı versiyonla biter; yeni versiyon sadece yeni run'ları etkiler.

```sql
core.workflow_waits (
  id text PK, tenant_id text NOT NULL, run_id text NOT NULL, token_id text NOT NULL,
  event_type text NOT NULL, subject_id text, closed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
)
-- submissions tablosuna eklenir:
ALTER TABLE core.submissions ADD COLUMN tracking_token_hash text UNIQUE;
```

### 2.6 Görevler ve atama

- `AssigneeSpec` çözümü görev oluşturma anında yapılır; [ADR 0746](../../adr/0746-workflow-assignee-resolution.md) uygulanır ve `role` + `each` her aktif üyeye ayrı görev üretir. İfade ve veri kümesi iç atamada etkin üyeyi seçer. Dış onay için adımda açıkça `email` alıcısı belirlenir.
- `approval` için ilk karar kipi ilk kararı kullanır. Tüm kararlar kipinde her etkin görev onaylamalıdır; ilk red adımı bitirir. Nisap kipinde gereken sayıda onay beklenir ve bu sayı artık mümkün değilse adım reddedilir. Düzeltme isteği adımı kapatır. İptal edilmiş, süresi dolmuş veya eskale edilmiş görevler sayılmaz. Bkz. [ADR 0729](../../adr/0729-workflow-human-step-decisions.md).
- Devretme: görev sahibi `allowDelegate` ise başka kullanıcıya devreder (olay kaydı); `workflows:manage` izni olan herkes yeniden atayabilir.
- Görev kararında `editableKeys` doluysa `submissions:edit` izni olan etkin görev sahibi izin verilen alanları düzenleyebilir. Özgün yayındaki kilitler ve güncel yanıt revizyonu doğrulanır. Yanıt düzenlemesi ve karar aynı işlemde kaydedilir. Bkz. [ADR 0759](../../adr/0759-workflow-task-response-values.md).

Üye onayı ve görevi, ifade sonucundan veya etkin veri kümesi satırından çalışma alanını okuyabilen üye bulabilir. Üye olmayan sonuç için üye görevi oluşmaz ve çalıştırma `workflow.no_assignees` kodunu saklar. Bkz. [ADR 0773](../../adr/0773-workflow-dynamic-member-assignments.md).

### 2.7 SLA ve eskalasyon

- `due_at` iş takvimine göre hesaplanır (`businessHours`, tatiller dataset'i: `date` kolonu). Süre sabit hafta, gün, saat, dakika ve milisaniye hassasiyetinde saniye birimleri kullanır. İş aralıkları yerel IANA saat dilimine, ISO hafta günlerine (Pazartesi 1) ve yerel tatil tarihlerine göre açılır. Aralık içinde gerçek geçen süre sayılır. Yaz saati geçişi ve hesaplama sınırı için bkz. [ADR 0727](../../adr/0727-workflow-elapsed-and-business-time.md).
- Son zaman için görevle aynı işlemde planlanan PostgreSQL zamanlayıcısı kullanılır. Bkz. [ADR 0749](../../adr/0749-workflow-task-deadlines.md).
- Hatırlatmalar kalıcı zamanlayıcıdan işlenir ve `reminded_at` ile kaydedilir. Bkz. [ADR 0753](../../adr/0753-workflow-task-reminders.md).
- Eskalasyon, token girişinden hesaplanan kalıcı zamanlayıcıyla yürütülür (`add`: yeni görev; `reassign`: önceki görev `escalated`). Bkz. [ADR 0756](../../adr/0756-workflow-task-escalation.md). Süre dolumunda `onTimeout: 'outcome'` adımı `timeout` ile ilerletir ve `workflow.sla.breached` olayı yazılır.
- Test için saat soyutlaması (`Clock` arayüzü; testlerde sahte saat).

### 2.8 E-postadan aksiyon

- Dış onay görevinin kurtarma tanıtıcısı görev son tarihine kadar ve en çok yedi gün geçerlidir. E-postada karar düğmeleri `/a/review?d=approved#locator.proof` gibi bağlantılar kullanır. Tarayıcı kanıtı HTTP başlığında gönderir. [ADR 1188](../../adr/1188-send-external-approval-proof-in-headers.md). Kanıt en çok on dakika geçerlidir ve başarılı kararla tüketilir. Eski bağlantı ve kurtarma tanıtıcısı yalnız aynı alıcıya yeniden e-posta göndermeyi sağlar. Bkz. [ADR 0779](../../adr/0779-external-approval-email.md) ve [ADR 1134](../../adr/1134-scope-emailed-task-authorization.md).
- **GET asla işlem yapmaz:** sayfa submission özetini (akış adımında `summaryKeys` ile seçilen alanlar; sensitive alanlar gösterilmez), karar seçimini ve yorum kutusunu gösterir; işlem `POST` ile (CSRF token'lı form). Bu, e-posta güvenlik tarayıcılarının linkleri otomatik ziyaret etmesine karşı zorunludur.
- Dış onaycı (`email`) göreve bu bağlantıyla erişir. Üye e-postası etkin oturumu, kuruluş üyeliğini ve görev kapsamını doğrulayan karar alanını açar. Üye onayı için oturum zorunludur. Bkz. [ADR 0795](../../adr/0795-workflow-member-approval-policy.md). Bkz. [ADR 0794](../../adr/0794-workflow-exit-approval-scope.md).

### 2.9 Bildirimler

- Uygulama içi bildirimler (`core.notifications`): görev atandı, hatırlatma, eskalasyon, bahsetme (yorumlarda `@`), run başarısız. Realtime `tenant` kanalından anlık; zil menüsü.
- Atanmış hedefin görev ve çalıştırma bildirimleri hedefteki içerikten hesaplanır. Etkin çalışma alanı, alıcı ve uygulama kanalı tercihi birincilde doğrulanır. Bildirim ve hesap içermeyen alıcı referansı hedefte tekrar güvenli biçimde kaydedilir. Yenileme sinyali birincilden yayımlanır. Bkz. [ADR 1102](../../adr/1102-deliver-assigned-workflow-inbox-notices.md).
- Atanmış hedefte özel bildirim adımı, alıcıyı birincilde doğrular ve adım sonucunu teslim isteğiyle aynı hedef işleminde kaydeder. İşçi güncel kapsamı ve kanal tercihini denetler. Bkz. [ADR 1106](../../adr/1106-route-assigned-workflow-step-notices.md).
- E-posta şablonları: `task-assigned`, `task-reminder`, `task-escalated`, `run-failed`, `respondent-status-changed`, `respondent-changes-requested`.
- Atanmış hedef, üye postası için görev veya çalıştırma durumunu ve günlük özet maddelerini sağlar. Etkin üyelik, çalışma alanı, alıcı tercihi, kimlik ve SMTP ayarı birincilde doğrulanır. Günlük özeti yalnız güncel hedefin işçisi açar. Bkz. [ADR 1104](../../adr/1104-route-workflow-member-email-and-digests.md).
- Kullanıcı tercihleri: kanal bazında aç/kapa, günlük özet modu (`users` → `preferences` jsonb kolonu eklenir).

### 2.10 Takip sayfası

- Gönderim anında formun yayımlanmış bir akışında `tracking.enabled` etkinse takip anahtarı verilir. Mesaj makbuzu `/s/status#token` yoluna bağlanır. Tarayıcı takip kanıtını HTTP başlığında gönderir. [ADR 1189](../../adr/1189-send-response-tracking-proof-in-headers.md). Hash saklanır ve aynı gönderimin tekrarı aynı anahtarı verir. Bkz. [ADR 0765](../../adr/0765-respondent-tracking-link.md). Etkin alındı e-postası bağlantıyı yalnız doğrulanmış alıcıya taşır. Bkz. [ADR 0767](../../adr/0767-tracking-link-in-receipt-email.md).
- Özel veritabanındaki takip bağlantısının yönlendirme özeti birincilde yalnız kuruluşu bulur. Anahtarın asıl özeti, yanıt durumu, yayımlanmış akış ve açık adımlar atanmış hedefte doğrulanır. Çalışma alanının etkinliği birincilden denetlenir. Eski bağlantı taşınmış yanıtı kaynak kimliğiyle bulabilir ve hedefte aynı özeti doğrular. Bkz. [ADR 1013](../../adr/1013-route-public-response-tracking.md).
- Sayfa: submission numarası, tarih, mevcut durum etiketi, `showSteps`'e göre adım zaman çizelgesi (yalnız `public: true` adımları; `none` gizler, `public` tamamlananları, `all` etkin açık adımları da gösterir; onaycı adları verilmez), açık inceleme adımı izinliyse doğrulanmış alıcıya gönderilen düzeltme bağlantısına yönlendirme.
- Makbuz ve e-posta aynı takip konumunu farklı kanıtlarla açar. E-posta kanıtı en çok on dakika geçerlidir. Eski bağlantının doğrulanmış adrese bağlı olması hâlinde kullanıcı o adrese yeni bağlantı isteyebilir. Bkz. [ADR 1136](../../adr/1136-scope-emailed-response-tracking.md).

### 2.11 Akış tasarımcısı

- Grafik editör: Faz 2'deki katmanlı yerleşim ve SVG bileşenleri yeniden kullanılır; düğümler adımlar, kenarlar etiketli geçişler; adım paleti (kategori grupları, eklenti adımları); sürükleyerek konumlama (`position` kaydı) veya "otomatik düzenle".
- Inspector: adım tipinin builder bileşeni veya `configSchema`'dan otomatik form; atama seçici (kullanıcı, rol, ifade, dataset, e-posta, dolduran); SLA editörü; geçiş koşulları için Faz 2 kural editörü. Görsel düzenleyici formun desteklenen yayın alanlarını gösterir. WFX düzenleyicisi alan, etkin işlev ve akış bağlamı başvurularını ekler. Bkz. [ADR 0758](../../adr/0758-workflow-condition-editor.md).
- Taslak/yayın, sürüm geçmişi, yayın öncesi denetim paneli. Akış yönetebilen üye, yalnız aynı formun yayımlanmış sürümlerini yeniden eskiye listeler ve seçili sürümün grafiğini salt okunur açar. Devam eden taslak editörde kalır. Bkz. [ADR 0757](../../adr/0757-workflow-version-history.md).
- Kayıt veya yayın isteği sırasında yapılan yeni grafik düzenlemeleri editörde kalır. Başarılı istek sunucunun ETag'ini ilerletir. Sonraki kayıt, yerel düzenlemeyi bu ETag ile gönderir. [ADR 1647](../../adr/1647-keep-workflow-edits-during-writes.md)
- Atanmış hedef, akış taslağını, geçmişi, bağlı formu, koşul betiklerini ve örnek yanıtı taşır. Birincil kuruluş üyeliğini, etkin eklentileri, çalışma alanını, rolleri ve saat dilimini doğrular. Yayın sürümü ve olayı hedefte birlikte kaydedilir. Bkz. [ADR 1014](../../adr/1014-route-workflow-editor.md).
- **Simülasyon:** örnek submission seçilir veya değerler girilir; insan adımlarında karar elle seçilir veya "otomatik onayla"; sahte saatle SLA ileri sarılır; efektler yan etkisiz kaydedilir (e-posta/webhook gönderilmez) ve zaman çizelgesi gösterilir.

## 3. Görevler

### P6-T01 — `@wrongform/workflow-engine`
- [x] Durum
- Bağımlılık: Faz 5
- Referans: §2.1, §2.4
- Dosyalar: `packages/workflow-engine/src/{definition,validate,reduce,tokens,duration,business-time}.ts`
- İş: tanım vld şeması, yayın denetimleri, `reduce`, token yönetimi, ISO süre ve iş saati hesabı.
- Kabul kriterleri: Property testler: rastgele geçerli akış + rastgele sonuç dizisi → token kaybı yok, her run sonlanır veya bekler; `join any` iptalleri doğru. Kapsam ≥ %95.

### P6-T01a — Sürümlü akış tanımını doğrula
- [x] Durum
- Bağımlılık: Faz 5 çıkış kapısı
- Referans: §2.1, §2.4, ADR 0721
- Dosyalar: `packages/workflow-engine/src/definition.ts`, saf paket giriş noktası ve sözleşme testleri
- Kabul kriterleri: Tetikleyici, adım, geçiş ve çalışma ayarları ortak VLD sözleşmesiyle ayrıştırılır. Çekirdek ve eklenti tetikleyicileri ayrılır. Tanım Node ve Chromium’da aynı kabul ve ret sonuçlarını verir.
- Doğrulama: Node ve Chromium’da 26 şekil, uç değer ve üretilen kimlik testi geçti. Mimari denetim saf pakette Node modüllerini engeller.

### P6-T01b — Yayımlanacak akış grafiğini doğrula
- [x] Durum
- Bağımlılık: P6-T01a
- Referans: §2.1, §2.4, ADR 0723
- Dosyalar: `packages/workflow-engine/src/validate.ts`, grafik denetimleri ve testleri
- Kabul kriterleri: Başlangıç, erişilebilir adımlar, hedefler, sonuç kapsaması, yalnız otomatik döngüler ve paralel birleşme dalları denetlenir. İfade ve eklenti kuralları aynı hata modelini kullanır. Yayın hataları deterministik sıra ve alan yolu taşır.
- Doğrulama: Node ve Chromium’da grafik ve ifade denetimlerinin 12 testi geçti. Hedefli satır kapsamı %100.

### P6-T01c — Sıralı akış girdilerini saf durum ve etkilere dönüştür
- [x] Durum
- Bağımlılık: P6-T01b
- Referans: §2.1, §2.4, ADR 0725
- Dosyalar: `packages/workflow-engine/src/{reduce,tokens}.ts` ve durum makinesi testleri
- Kabul kriterleri: Başlangıç, bekleme, sıralı sonuç, iptal ve hata etkileri deterministiktir. Eski token sonucu sonraki adımı ilerletmez. Tamamlanmış veya iptal edilmiş akışa gelen tekrar etkisizdir. Beş yüz giriş sınırı uygulanır.
- Doğrulama: Node ve Chromium’da sekiz durum testi geçti. Üretilen sıralı akışlar token kaybı olmadan tamamlandı. Saf paket hedefli satır kapsamı %98,55.

### P6-T01d — Paralel dalları güvenle birleştir
- [x] Durum
- Bağımlılık: P6-T01c
- Referans: §2.4, ADR 0726
- Dosyalar: `packages/workflow-engine/src/{reduce,tokens}.ts` ve paralel durum testleri
- Kabul kriterleri: Her dal kendi token kimliğini ve kökenini korur. Birleşme tüm dalları veya ilk dalı bekler. İlk dal seçildiğinde yalnız eşleşen grubun açık görevleri ve iç içe dalları iptal edilir. Geç kalan sonuçlar etkisiz kalır.
- Doğrulama: Node ve Chromium’da üretilen dal boyutları ve geliş sıraları, iç ayrım iptali ve hata sınırları doğrulandı.

### P6-T01e — Süreyi ve iş takvimini hesapla
- [x] Durum
- Bağımlılık: P6-T01a
- Referans: §2.2, §2.7, ADR 0727
- Dosyalar: `packages/workflow-engine/src/{duration,business-time}.ts` ve zaman testleri
- Kabul kriterleri: ISO süreleri, iş günleri, yerel tatiller ve yaz saati geçişi Node ve Chromium’da aynı sonucu verir. Hatalı takvim ve süreler reddedilir.
- Doğrulama: Node ve Chromium’da Cuma-Pazartesi, yerel tatil, yaz saati ve girdi sınırları doğrulandı.

### P6-T02 — Adım/tetikleyici SDK'sı ve `workflow-core-steps`
- [x] Durum
- Bağımlılık: P6-T01
- Referans: §2.2, §2.3, `06 §4`
- Dosyalar: `packages/plugin-sdk/src/workflow.ts`, `plugins/workflow-core-steps/*`
- İş: arayüzler, tüm çekirdek adımlar (sunucu mantığı + builder inspector'ları), conformance genişletmesi (adım tipleri için).
- Kabul kriterleri: Her adım tipi için birim test (sahte StepContext).

### P6-T02a — Kontrol adımlarını kaydet
- [x] Durum
- Bağımlılık: P6-T01
- Referans: §2.2, §2.4, `06 §4`, ADR 0728
- Dosyalar: `packages/plugin-sdk/src/workflow.ts`, `packages/testing/src/check.ts`, `plugins/workflow-core-steps/*`
- Kabul kriterleri: Koşul, zamanlayıcı, paralel ayrım ve birleşme sahte adım bağlamında doğru sonuç üretir. Conformance biçimsiz adım tanımlarını reddeder.
- Doğrulama: Dört kontrol adımı, SDK conformance ve paketlenmiş eklenti denetiminden geçti.

### P6-T02b — Onay, düzeltme ve insan görevini kaydet
- [x] Durum
- Bağımlılık: P6-T02a
- Referans: §2.2, §2.6, §2.7 ve ADR 0729
- Dosyalar: `packages/{schema,plugin-sdk,workflow-engine}` için ortak görev sözleşmesi ve `plugins/workflow-core-steps/src/human.ts`
- Kabul kriterleri: İlk karar, tüm kararlar ve nisap sonuçları doğrulanır. Düzeltme ve kontrol listesi kendi görev etkilerini oluşturur. SLA sonucu yalnız açıkça etkinse ilan edilir ve üretilir.

### P6-T02c — Yanıtı değiştiren otomatik adımları kaydet
- [x] Durum
- Bağımlılık: P6-T02a
- Referans: §2.2, §2.6 ve ADR 0730
- Dosyalar: `packages/plugin-sdk/src/workflow.ts` ve `plugins/workflow-core-steps/src/response.ts`
- Kabul kriterleri: Durum, etiket, tek hesap ataması ve form değerleri yetkili güncelleme işlevine iletilir. Geçersiz sonuç yazma yapmaz.

### P6-T02d — Dış etkili otomatik adımları kaydet
- [x] Durum
- Bağımlılık: P6-T02a
- Referans: §2.2, §2.5, ADR 0731
- Dosyalar: `packages/plugin-sdk/src/workflow.ts` ve `plugins/workflow-core-steps/src/operations.ts`
- Kabul kriterleri: Bildirim, belge, webhook ve sınıflandırma sahte konak üzerinden doğru girdiyi ve sonucu taşır. Konak geçici hatası yeniden deneme için çağırana iletilir. Webhook gövdesi açıkça seçilen değerlerle sınırlıdır.

### P6-T02e — Yerleşik adım ayarlarını düzenle
- [x] Durum
- Bağımlılık: P6-T02b, P6-T02c, P6-T02d
- Referans: §2.2, §2.11, `06 §4` ve ADR 0734
- Dosyalar: `packages/plugin-sdk/src/builder.ts` ve `plugins/workflow-core-steps/src/builder/*`
- Kabul kriterleri: Her yerleşik adım kendi yapılandırma bileşenini kaydeder. Dal ve alan seçimleri okunabilir adlar gösterir. Değişiklikler klavye ve işaretçiyle düzenlenebilir, mevcut seçimler kaybolmaz.
- Doğrulama: 15 bileşen kaydı, klavye ile birleşme kipi ve adla paralel dal seçimi Chromium’da geçti.

### P6-T03 — Sunucu çalışma zamanı
- [x] Durum
- Bağımlılık: P6-T02
- Referans: §2.5, `03 §9`
- Dosyalar: `apps/server/src/services/workflow/{triggers,runtime,effects,advance-job,failures}.ts`, migration (workflows, workflow_versions, workflow_runs, workflow_tasks, workflow_waits, submissions.tracking_token_hash)
- İş: tetikleme, advance işi, efekt uygulama, dış çağrılı adımların iş bölünmesi, hata ve retry, adımdan yeniden deneme.
- Kabul kriterleri: Aynı run için eş zamanlı iki advance işi veri bozmaz (kilit testi); süreç ortasında çökme sonrası run kaldığı yerden devam eder (worker öldürme testi).
- Doğrulama: İşçi çökme ve eşzamanlı girdi testleri gerçek PostgreSQL ile geçti. Belge, kayıtlı webhook, sınıflandırma ve bildirim işçileri ayrı bütünleşme testlerinden geçti.

### P6-T03a — Akış tablolarını ve kalıcı girdi kuyruğunu ekle
- [x] Durum
- Bağımlılık: P6-T01
- Referans: §2.5, `03 §9` ve ADR 0732
- Dosyalar: `packages/kernel/migrations/0092_workflow_storage.sql` ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Kuruluş izolasyonu, sürüm bütünlüğü, yinelenen tetikleme ve sonuç girdileri gerçek PostgreSQL ile doğrulanır.

### P6-T03b — Çalıştırma girdisini tek işlemde ilerlet
- [x] Durum
- Bağımlılık: P6-T03a
- Referans: §2.4, §2.5 ve ADR 0733
- Dosyalar: `apps/server/src/services/workflow/advance-job.ts` ve saf motorun kalıcı durum şeması
- Kabul kriterleri: Aynı çalıştırmaya iki eşzamanlı ilerletme aynı girdiyi iki kez uygulamaz. Efekt yazımı hata verirse hem durum hem girdi işareti geri alınır. Yeniden deneme kalıcı olay zamanını kullanır.

### P6-T03c — Durum etkilerini aynı işlemde kaydet
- [x] Durum
- Bağımlılık: P6-T03b
- Referans: §2.5, §2.6 ve ADR 0735
- Dosyalar: `apps/server/src/services/workflow/effects.ts` ve çekirdek olay kataloğu
- Kabul kriterleri: Adım ve zamanlayıcı çağrıları işlemli outbox’a yazılır. Atanan görevler ve beklemeler aynı kapsamda kaydedilir. İptal yalnız ilgili token kayıtlarını kapatır.

### P6-T03d — Kalıcı iş aktarımını bağla
- [x] Durum
- Bağımlılık: P6-T03c
- Referans: §2.5 ve ADR 0741
- Dosyalar: `apps/server/src/services/workflow/dispatch.ts` ve çekirdek olay kataloğu
- Kabul kriterleri: Tekil olay aynı kuyruk kimliğini verir, zamanlayıcı gelecekteki ana planlanır, yinelenen girdi yeniden kuyruklanmaz ve durdurma sinyali işleyiciye gider.

### P6-T03e — Yayın sürümünden akış çalıştırması başlat
- [x] Durum
- Bağımlılık: P6-T03d, P6-T09e
- Referans: §2.3, §2.5 ve ADR 0742
- Dosyalar: `apps/server/src/services/workflow/{environment,triggers}.ts`
- Kabul kriterleri: Oluşturma veya durum olayı aynı kuruluş ve formun yayın sürümünü başlatır. Tekrar aynı çalıştırmayı verir. İfade ve zaman anlık görüntüsü korunur.

### P6-T03f — İşçide aktif adımı ve zamanlayıcıyı çalıştır
- [x] Durum
- Bağımlılık: P6-T03e
- Referans: §2.4, §2.5 ve ADR 0743
- Dosyalar: `apps/server/src/services/workflow/{runtime,step-execution,response-metadata}.ts` ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Etkin adım, bekleyen zamanlayıcı ve geç kalan sonuç ayrılır. Gerçek veritabanı ve pg-boss işinde, eklenti yanıt durumunu denetim kaydıyla günceller. İş tekrarı yeniden yazmaz, ilerletme normal girdi kuyruğunu kullanır.

### P6-T03g — İç adım denemelerini ve hata sonucunu sakla
- [x] Durum
- Bağımlılık: P6-T03f
- Referans: §2.5 ve ADR 0744
- Dosyalar: `apps/server/src/services/workflow/failures.ts`, işçi ve motor girdi şeması
- Kabul kriterleri: Hatalı işin kısmi yazıları geri alınır. Aynı deneme ya da sonuç tekrarlanmaz. 1, 5 ve 30 dakika sonra denemeler çalışır, son hata güvenli kodla kaydedilir. Kesilme işin normal yeniden teslimine bırakılır.

### P6-T03h — Kurulum işçisinde iç akışları etkinleştir
- [x] Durum
- Bağımlılık: P6-T03g
- Referans: §2.5 ve ADR 0745
- Dosyalar: `apps/server/src/configured-server.ts`, `apps/server/src/services/workflow/{host,runs}.ts`
- Kabul kriterleri: Yayımlanmış ve bağlı bir akış normal kurulum işçisinde çalışır. Yetkili kullanıcı kendi çalışma alanındaki yanıttan başlatır ve sonucu okur. Akışın yazdığı durum olayı yeni bir otomatik işlem zinciri açmaz.

### P6-T03i — Çalıştırmayı yanıt kutusundan iptal et
- [x] Durum
- Bağımlılık: P6-T03h, P6-T04b
- Referans: §2.5 ve ADR 0750
- Dosyalar: çalışma API'si, işçi ve yanıt kutusu
- Kabul kriterleri: Yayımlanmış izin geçerliyse yetkili kullanıcı iptal girebilir. Yinelenen veya geç kalan karar ve iş etkisiz kalır. İptal sonrası açık görev kapanır ve çalışma geçmişi korunur.

### P6-T03j — Bitiş sonucunu yanıt durumuna uygula
- [x] Durum
- Bağımlılık: P6-T03i
- Referans: §2.3, §2.5 ve ADR 0754
- Dosyalar: akış doğrulama, durum üstverisi ve tasarımcı
- Kabul kriterleri: Yayımlanmış hedefi geçerli sonuç değiştirir. Kaynak yanıt denetim izi alır. Kaldırılmış hedef uygulanmaz ve çalışma kapanır.

### P6-T03k — Başarısız iç adımdan yeniden dene
- [x] Durum
- Bağımlılık: P6-T03g, P6-T03h
- Referans: §2.5 ve ADR 0763
- Dosyalar: işçi durumu, yeniden deneme rotası, yanıt kutusu, testler
- Kabul kriterleri: Tek etkin iç adım dört başarısız denemeden sonra işaretlenir. Yönetici aynı çalışma ve yayında yeni token ile yeniden dener. Önceki adımlar ve kayıtlar yeniden çalışmaz. Eşzamanlı tekrarlar tek iş üretir.

### P6-T03l — Akıştan özel PDF belgesi üret
- [x] Durum
- Bağımlılık: P6-T03h, P6-T02d
- Referans: §2.5, phase-4 §2 ve ADR 0774
- Dosyalar: iş akışı konağı, belge işçisi, belge istek kaydı ve PostgreSQL bütünleşme testi
- Kabul kriterleri: Yayımlanmış PDF adımı kaynak yanıtın özel belge işini yalnız bir kez kuyruğa alır. İş ve süreç yeniden başlatılsa da akış aynı işin sonucuyla devam eder. Üretim yetkisi yayını yapan etkin aktörden yeniden çözülür. İptal edilen token gecikmiş sonuçla devam etmez.

### P6-T03m — İşçi çöktüğünde kalıcı akış girdisini yeniden işle
- [x] Durum
- Bağımlılık: P6-T03d, P6-T03f
- Referans: §2.5 ve ADR 0777
- Dosyalar: gerçek PostgreSQL süreç testi
- Kabul kriterleri: Ayrı çalışma işlemi bir akış efekti yazdıktan sonra commit öncesi öldürülür. Etki ve ilerleme işareti kaydedilmez. Yeni işçi aynı girdiyi tamamlar ve etkinin bir kopyasını yazar.

### P6-T03n — Kayıtlı hedefe kalıcı webhook sinyali gönder
- [x] Durum
- Bağımlılık: P6-T03h, P6-T03m
- Referans: §2.2, §2.5, 07-api §5 ve ADR 0785
- Dosyalar: iş akışı konağı, webhook taşıması, migration ve bütünleşme testi
- Kabul kriterleri: Yayımlanmış adım, yönetilen etkin hedefe yanıt kimliğini imzalı gönderir. Kapsam ve yayın sahibinin izinleri gönderim öncesi tekrar denetlenir. Kapanan adım veya değişen hedef için eski iş ağ erişimi yapmaz. Geçerli sonuç akışı ilerletir.

### P6-T03o — Akış adımından ekip üyesine uygulama bildirimi ver
- [x] Durum
- Bağımlılık: P6-T03h, P6-T07c
- Referans: §2.2, §2.5, §2.9 ve ADR 0787
- Dosyalar: iş akışı konağı, bildirim tüketicisi, adım ayarları ve bütünleşme testi
- Kabul kriterleri: Kaynak çalışma alanındaki uygun üyeler, kapalı olmayan kanalda tek bildirim alır. Aynı adım tekrar çalıştığında bildirim yinelenmez. Yetkisiz veya dış hedef seçilirse veri gönderilmez.

### P6-T03p — Kayıtlı webhooka seçilmiş güvenli alanları gönder
- [x] Durum
- Bağımlılık: P6-T03n, P6-T06c
- Referans: §2.2, §2.5, 07-api §5 ve ADR 0789
- Dosyalar: iş akışı konağı, tasarımcı, kaynak projeksiyonu ve bütünleşme testi
- Kabul kriterleri: Yalnız seçilmiş hassas olmayan alanların skaler değerleri kayıtlı hedefe gider. Hassasiyet veya içerik revizyonu değişirse iş akışı veri göndermeden başarısız olur. Kalıcı istek ve olay alan değerlerini taşımaz.

### P6-T03q — Formun mevcut AI ayarlarıyla akış yanıtını sınıflandır
- [x] Durum
- Bağımlılık: P6-T03h, P6-T03m
- Referans: §2.2, §2.5, phase-5 §2 ve ADR 0790
- Dosyalar: iş akışı konağı, sınıflandırma işçisi ve bütünleşme testi
- Kabul kriterleri: Yalnız geçerli yayın etiketi akış sonucuna girer. Güncel sınıf tekrar model çağrısı yapmaz. İş sırasında kaynak değişir veya token kapanırsa eski sonuç uygulanmaz. Model hatası güvenli başarısızlık verir.

### P6-T03r — Akış adımından ekip üyesine e-posta işi çıkar
- [x] Durum
- Bağımlılık: P6-T03o, P6-T07g, P6-T07h
- Referans: §2.2, §2.5, §2.9 ve ADR 0792
- Dosyalar: iş akışı konağı, üye SMTP işi, adım ayarları ve bütünleşme testi
- Kabul kriterleri: Yalnız etkin ve uygun üyenin açık e-posta kanalı işi alır. İş kabulü ve adım sonucu atomiktir. İşçi güncel kapsamı doğrular. E-posta giriş gerektiren bağlantı taşır.

### P6-T04 — Görevler ve atama
- [x] Durum
- Bağımlılık: P6-T03
- Referans: §2.6
- Dosyalar: `apps/server/src/services/workflow/{assignees,tasks,decisions,delegation}.ts`
- İş: atama çözümü (6 tür), karar modları, düzenlenebilir alanlar, devretme ve yeniden atama.
- Kabul kriterleri: `quorum: 2` / `all` / `any` senaryoları; dataset'ten yönetici bulma senaryosu.
- Doğrulama: Nisap, tümü, ilk karar ve veri kümesi üye çözümü gerçek PostgreSQL işçisiyle geçti. Dış e-posta onayı ve doğrulanmış yanıt sahibi incelemesi kendi senaryolarında doğrulandı.

### P6-T04a — Atama hedefini kuruluş ve çalışma alanında çöz
- [x] Durum
- Bağımlılık: P6-T03h
- Referans: §2.6 ve ADR 0746
- Dosyalar: `apps/server/src/services/workflow/assignees.ts`
- Kabul kriterleri: Etkin üyelik, ortak rol, kişi başına rol, ifade ve veri seti sonuçları doğru alıcıyı seçer. Arşivli veri seti ve doğrulanmamış dolduran adresi atama üretmez.

### P6-T04b — Üye ve rol görevlerini çalıştır
- [x] Durum
- Bağımlılık: P6-T04a
- Referans: §2.6 ve ADR 0747
- Dosyalar: `apps/server/src/services/workflow/{tasks,decisions}.ts`, işçi ve yanıt kutusu
- Kabul kriterleri: Yalnız yetkili faal görev sahibi karar verebilir. Eşzamanlı ilk karar, tümü ve nisap aynı token'ı yalnız bir kez ilerletir. Açık görev yoksa çalıştırma hata kaydeder.

### P6-T04c — Üye görevini devret veya yeniden ata
- [x] Durum
- Bağımlılık: P6-T04b
- Referans: §2.6 ve ADR 0751
- Dosyalar: `apps/server/src/services/workflow/delegation.ts` ve görev kutusu
- Kabul kriterleri: Yalnız yetkili görev sahibi veya yönetici aktarabilir. Hedefin güncel yanıt izni vardır. Eski sahip karar veremez, görev süresi ve denetim izi korunur.

### P6-T04d — Kararla aynı işlemde izinli yanıt alanlarını düzenle
- [x] Durum
- Bağımlılık: P6-T04b
- Referans: §2.6 ve ADR 0759
- Dosyalar: görev listesi ve karar rotası, mevcut yanıt düzenleyicisi, SDK ve bütünleşme testleri
- Kabul kriterleri: Yalnız üyeye atanmış açık görevde seçili alanlar düzenlenir. Güncel yanıt revizyonu ve yayımlanmış doğrulama kuralları uygulanır. Hatalı veya eskimiş düzenlemede ne karar ne yanıt değişikliği yazılır.

### P6-T04e — Doğrulanmış yanıt sahibinden akış içinde düzeltme iste
- [x] Durum
- Bağımlılık: P6-T03h, P6-T04b
- Referans: §2.4, §2.5, 07-api §4 ve ADR 0768
- Dosyalar: işçi, yanıt düzenleme, düzeltme bildirimi, migration ve bütünleşme testi
- Kabul kriterleri: İnceleme görevi özgün doğrulanmış alıcıya mevcut düzeltme rotasını gönderir. Saklanan alan kapsamı ve görev, yayınla eşleşir. Geçerli düzeltme aynı işlemde görevi tamamlar ve `resubmitted` girdisini kaydeder. Süresi bitmiş veya iptal edilmiş görev tekrar açılmaz. Doğrulanmış alıcı veya uygun alan yoksa çalışma ürün hata koduyla durur.

### P6-T04f — İfade ve veri kümesinden kuruluş üyesine görev ata
- [x] Durum
- Bağımlılık: P6-T04a, P6-T04b
- Referans: §2.6 ve ADR 0773
- Dosyalar: işçi, alıcı çözümleme ve iş akışı bütünleşme testi
- Kabul kriterleri: Yayımlanmış onay veya görev, ifadeden ya da etkin veri kümesi satırından uygun üyeyi bulur. Kayıt üye kimliğiyle saklanır. Üye olmayan veya çalışma alanına erişemeyen hedefle görev açılamaz ve güvenli hata kaydı oluşur.

### P6-T05 — SLA, hatırlatma, eskalasyon
- [x] Durum
- Bağımlılık: P6-T04
- Referans: §2.7
- Dosyalar: `apps/server/src/services/workflow/sla.ts`, `packages/kernel/src/clock.ts`
- İş: due hesaplama (iş saatleri ve tatiller), SLA işi, eskalasyon modları, sahte saat.
- Kabul kriterleri: Cuma 17:30'da 8 iş saatlik SLA, Pazartesi doğru saatte dolar (saat dilimi ve tatil testleri).
- Doğrulama: İş takvimi testi, Tallinn saatinde Cuma 17.30 başlangıcının Pazartesi 16.30 sonucunu ve Pazartesi tatilde Salı 16.30 sonucunu doğruladı. Gerçek işçi son süre ve hatırlatma senaryolarını geçti.

### P6-T05a — Görev son zamanını işlet
- [x] Durum
- Bağımlılık: P6-T04b
- Referans: §2.7 ve ADR 0749
- Dosyalar: `apps/server/src/services/workflow/{sla,tasks,effects,runtime}.ts`
- Kabul kriterleri: Etkin kuruluş tatil verisi ve iş takvimi doğru son zamanı hesaplar. Tamamlanmış görev yeniden kapanmaz. Süresi geçen açık görev bir olay ve isteğe bağlı zaman aşımı sonucu üretir.

### P6-T05b — Görev hatırlatmalarını zamanla
- [x] Durum
- Bağımlılık: P6-T05a
- Referans: §2.7 ve ADR 0753
- Dosyalar: işçi, SLA zamanlama kodu ve görev kutusu
- Kabul kriterleri: Hatırlatma doğru anda ve tek kez işlenir. Kapalı veya süresi geçmiş görev hatırlatılmaz. Görev kutusu son hatırlatmayı gösterir.

### P6-T05c — Açık görevleri ekle veya yeniden ata kipinde eskale et
- [x] Durum
- Bağımlılık: P6-T05b
- Referans: §2.7 ve ADR 0756
- Dosyalar: işçi, görev eskalasyonu ve zamanlayıcı
- Kabul kriterleri: Ekleme özgün görevi açık tutar, yeniden atama eskale olarak kapatır. Uygun hedef yoksa görev korunur. Tekrar edilen iş yeni görev açmaz.

### P6-T06 — E-postadan aksiyon
- [x] Durum
- Bağımlılık: P6-T04
- Referans: §2.8, `07 §4.9`
- Dosyalar: `apps/runtime/src/action/*`, `apps/server/src/services/workflow/action-links.ts`
- İş: token üretimi, aksiyon sayfası, POST işlemi, tek kullanımlık ve süre denetimleri.
- Kabul kriterleri: GET isteği hiçbir durumu değiştirmez (test); kullanılmış token ikinci kez çalışmaz.

### P6-T06a — Kapsamlı dış onay bağlantısını güvenle işle
- [x] Durum
- Bağımlılık: P6-T03i, P6-T04b
- Referans: §2.8, 07-api §4.9 ve ADR 0778
- Dosyalar: aksiyon rotası, katılımcı arayüzü, görev migration'ı ve bütünleşme testi
- Kabul kriterleri: GET başlık, izinli kararlar ve kısa ömürlü istek kanıtı verir. GET ve hatalı POST görevi tüketmez. Geçerli POST tek iş kapsamında tamamlama kaydı ve akış girdisi yazar. Tekrar, iptal ve geçmiş süre reddedilir. Yanıt değerleri görünmez.

### P6-T06b — Açık dış onay görevine e-posta bağlantısı gönder
- [x] Durum
- Bağımlılık: P6-T06a, P6-T04b
- Referans: §2.8, 07-api §4.9 ve ADR 0779
- Dosyalar: işçi, alıcı ve görev bağlamı, olay kataloğu, e-posta şablonu, SMTP eklentisi ve bütünleşme testi
- Kabul kriterleri: Yayımlanmış onaya açıkça yazılan e-posta hedefi aynı görevten türetilen tek onay bağlantısını alır. Bağlantı ve adres olay verisine yazılmaz. Görev iptal edilmiş, tamamlanmış veya süresi bitmişse gönderim atlanır. Gelen e-postadaki bağlantıyla izinli karar alınır.

### P6-T06c — Dış onay sayfasında seçilmiş güvenli alanları özetle
- [x] Durum
- Bağımlılık: P6-T06a, P6-T09
- Referans: §2.8, 07-api §4.9 ve ADR 0780
- Dosyalar: onay adımı ayarları, yayın denetimi, aksiyon sorgusu ve katılımcı arayüzü
- Kabul kriterleri: Yayımlanmış onay adımında seçilen alanlar özet olarak görünür. Hassas, dosya, tekrarlı veya yayımdan çıkarılmış alanlar verilmez. E-posta ve kalıcı olaylar özet değerlerini taşımaz.

### P6-T06d — Üye e-postasında doğru kuruluşu aç
- [x] Durum
- Bağımlılık: P6-T07g, P6-T07h
- Referans: §2.8, 07-api §4.9 ve ADR 0788
- Dosyalar: üye e-posta bağlantısı, uygulama yönlendirmesi, kuruluş seçimi ve tarayıcı testi
- Kabul kriterleri: Hedef zaten etkinse bağlantı doğrudan yanıtı açar. Başka kuruluş seçiliyse etkin üyeye tek geçiş düğmesi gösterilir. Üye olmayan veya oturumu olmayan kişi kuruluş içeriğine erişemez.

### P6-T06e — Üye bildiriminden doğrudan açık göreve git
- [x] Durum
- Bağımlılık: P6-T06d, P6-T08c
- Referans: §2.8, 07-api §4.9 ve ADR 0791
- Dosyalar: bildirim bağlantısı, yönetim yönlendirmesi, görev kutusu ve tarayıcı testi
- Kabul kriterleri: Üye bildirimindeki bağlantı doğru yanıtın görev sekmesini açar. Yetkili açık görev varsa karar alanı odaklanır. Eski görev bağlantısı başka görevde karar üretmez.

### P6-T06f — Üye onayında oturum kanıtı
- [x] Durum
- Bağımlılık: P6-T06e
- Referans: §2.8 ve ADR 0795
- Kabul kriterleri: Üye oturumu, güncel kuruluş üyeliği ve açık görev kapsamı mevcut bildirim akışında doğrulanır.

### P6-T07 — Bildirimler ve tercihler
- [x] Durum
- Bağımlılık: P6-T04
- Referans: §2.9, `03 §10` (notifications)
- Dosyalar: `apps/server/src/services/notifications/*`, `apps/admin/src/components/notification-bell.tsx`, `apps/admin/src/pages/me/preferences.tsx`, e-posta şablonları
- İş: uygulama içi bildirimler, realtime, şablonlar, tercihler, günlük özet işi, yorumlarda bahsetme.
- Kabul kriterleri: Tercihte kapatılan kanal kullanılmaz; özet modu tek e-posta üretir.

### P6-T07a — Görev bildirimini uygulama içinde sakla
- [x] Durum
- Bağımlılık: P6-T04b
- Referans: §2.9, `03 §10` ve ADR 0755
- Dosyalar: bildirim migration'ı, tüketici ve okuma API'si
- Kabul kriterleri: Yalnız aktif uygun alıcı görev bildirimini görür. Aynı olay tek bildirim üretir. Alıcı okundu bilgisini değiştirebilir.

### P6-T07b — Görev bildirimini açık sekmelere anında yansıt
- [x] Durum
- Bağımlılık: P6-T07a
- Referans: §2.9, 07-api §4.9 ve ADR 0770
- Dosyalar: bildirim yazıcısı, realtime geçidi, bildirim menüsü ve tarayıcı testi
- Kabul kriterleri: Atama ve okuma değişiklikleri aynı üyenin açık sekmelerini yeniler. Başka üye veya kuruluş geçiş sinyalini almaz. Bağlantı yeniden kurulduğunda menü güncellenir.

### P6-T07c — Uygulama içi görev bildirimleri tercihini yönet
- [x] Durum
- Bağımlılık: P6-T07a, P6-T07b
- Referans: §2.9, 07-api §4.9 ve ADR 0775
- Dosyalar: hesap tercihi, bildirim menüsü ve yazıcısı, migration, SDK ve bütünleşme testi
- Kabul kriterleri: Hesap sahibi uygulama içi yeni görev bildirimlerini kapatabilir ve yeniden açabilir. Önceden kaydedilen bildirimler okunabilir. Kapalı kanalda yeni bildirim oluşmaz. API anahtarı başka hesabın tercihine erişemez.

### P6-T07d — Başarısız çalıştırmayı yetkili yayın sahibine bildir
- [x] Durum
- Bağımlılık: P6-T07c, P6-T03k
- Referans: §2.9, 07-api §4.9 ve ADR 0781
- Dosyalar: bildirim yazıcısı, menü, migration ve bütünleşme testi
- Kabul kriterleri: Başarısız çalıştırma etkin ve yetkili yayın sahibine bir uygulama bildirimi oluşturur. Kapalı kanal ve kaynak erişimi denetlenir. Kayıt yalnız kaynak yanıt ve çalışma kimliklerine bağlanır. Ham hata ve form değerleri bildirimde bulunmaz.

### P6-T07e — Eskale görevin yeni sahibini bilgilendir
- [x] Durum
- Bağımlılık: P6-T05c, P6-T07d
- Referans: §2.7, §2.9, 07-api §4.9 ve ADR 0782
- Dosyalar: görev eskalasyonu, çekirdek olay kataloğu, bildirim tüketicisi, menü ve bütünleşme testi
- Kabul kriterleri: Ekleme ve yeniden atama kipinde yeni açık görev, uygun alıcıya tek eskalasyon bildirimi verir. Kanal tercihi korunur. Kaynak görevin üstüne ikinci atama bildirimi yazılmaz.

### P6-T07f — Yanıt notunda seçilen üyeyi bilgilendir
- [x] Durum
- Bağımlılık: P6-T07e
- Referans: §2.9, 07-api §4.6 ve ADR 0783
- Dosyalar: yanıt notu, üye arama, bildirim, SDK, arayüz ve bütünleşme testi
- Kabul kriterleri: Yazar aynı çalışma alanında yetkili üyeleri seçer. Tekrarlanan istekte ikinci not veya bildirim yazılmaz. Kanalı kapalı üyeye bildirim gitmez. Not metni bildirimden veya olaydan okunamaz.

### P6-T07g — Açık e-posta kanalından üye bildirimlerini gönder
- [x] Durum
- Bağımlılık: P6-T07e
- Referans: §2.9, 07-api §4.9, ADR 0784
- Dosyalar: hesap tercihi, SMTP teslimi, çekirdek olay, menü ve bütünleşme testi
- Kabul kriterleri: Atama, hatırlatma, eskalasyon ve akış hatası uygun üyeye giriş bağlantısıyla bildirilir. Kanal varsayılan kapalıdır. Uygulama içi tercih bağımsızdır. İzni veya açık görevi kalmayan alıcı atlanır.

### P6-T07h — Üye e-postalarını günlük özette topla
- [x] Durum
- Bağımlılık: P6-T07g
- Referans: §2.9, 07-api §4.9 ve ADR 0786
- Dosyalar: hesap tercihi, SMTP şablonu, günlük özet işçisi ve bütünleşme testi
- Kabul kriterleri: Etkin özet, aynı kuruluş ve üyeye aynı UTC günü için tek e-posta verir. Kapanan görevler ve erişilemeyen kaynaklar özetten çıkarılır. E-posta kapatılırsa teslim atlanır. Zil anında güncellenir.

### P6-T07i — Doğrulanmış yanıt sahibine durum e-postası gönder
- [x] Durum
- Bağımlılık: P6-T11c, P6-T07g, P6-T03j
- Referans: §2.9, §2.10, 07-api §4.9 ve ADR 0793
- Dosyalar: iş akışı durum güncellemesi, takip, SMTP ve bütünleşme testi
- Kabul kriterleri: Yalnız açık seçeneğe, geçerli takip kapsamına ve özgün doğrulanmış alıcıya sahip gerçek durum değişikliği e-posta üretir. Alıcı mevcut takip sayfasını açar. Eski istek ile ham yanıt ve alıcı adresi e-postadan dışarı çıkmaz.

### P6-T08 — Görev kutusu
- [x] Durum
- Bağımlılık: P6-T04
- Referans: `07 §4.9`
- Dosyalar: `apps/admin/src/pages/tasks/*`
- İş: "Görevlerim" listesi (filtre: durum, form, süre), görev detayı (submission görünümü + karar formu + düzenlenebilir alanlar), izin verilen adımlarda toplu onay.
- Kabul kriterleri: Klavyeyle 20 görev ardışık karara bağlanabilir (kısayollar).
- Doğrulama: Chromium 20 klavye kararını ve hata sonrası odağı doğruladı. PostgreSQL filtre ve atomik toplu onay senaryolarını geçti.

### P6-T08a — Görevleri kuruluş gezinmesinde birleştir
- [x] Durum
- Bağımlılık: P6-T04b
- Referans: §2.6, `07 §4.9` ve ADR 0752
- Dosyalar: kuruluş görev sayfası, yanıt kutusu ve görev liste API'si
- Kabul kriterleri: Kullanıcı kuruluşun farklı formlarındaki kendi görevlerine tek sayfadan ulaşır. Kaynak yanıt bağlantısı gerçek yanıta açılır. Başka forma ait kimlik gösterilmez.

### P6-T08b — Görevleri duruma, forma ve son tarihe göre süz
- [x] Durum
- Bağımlılık: P6-T08a
- Referans: §2.6, 07-api §4.9 ve ADR 0769
- Dosyalar: kuruluş görev sayfası, görev API'si ve SDK
- Kabul kriterleri: Kuruluş görev sayfası açık görevleri ve üyenin tamamladığı görevleri gösterir. Form ve süre süzgeçleri sunucuda sonuç sınırından önce çalışır. Kapanan görevin geçmiş satırı yeni karar denetimleri göstermez.

### P6-T08c — Görev kararlarını klavyeyle sırayla kaydet
- [x] Durum
- Bağımlılık: P6-T08b
- Referans: §2.6 ve ADR 0772
- Dosyalar: kuruluş görev kutusu ve tarayıcı testi
- Kabul kriterleri: Karar kontrolüne odaklanan kullanıcı gerekli kararı ve yorumu klavye ile girer ve Ctrl veya Command ile Enter tuşuna basarak kaydeder. Başarıdan sonra odak sıradaki açık göreve geçer. Sunucu hatasında odak ve girdi korunur. Yirmi görev klavye ile ardışık tamamlanır.

### P6-T08d — Yayın izni olan görevleri birlikte onayla
- [x] Durum
- Bağımlılık: P6-T08b, P6-T04b
- Referans: §2.6, 07-api §4.9 ve ADR 0776
- Dosyalar: onay adımı sözleşmesi ve ayarları, toplu karar rotası, görev kutusu ve bütünleşme testi
- Kabul kriterleri: Yalnız yayımlanmış adımda açıkça izin verilen ve oturum üyesinin onaylayabildiği görevler seçilir. Onay yorum gerektiriyorsa görev toplu işleme katılmaz. Her karar normal denetimleri ve olayları kullanır. Eski, yetkisiz veya farklı bağlamdaki bir görev tüm toplu işlemi geri alır.

### P6-T09 — Akış tasarımcısı
- [x] Durum
- Bağımlılık: P6-T02
- Referans: §2.11
- Dosyalar: `packages/builder-react/src/workflow/*`, `apps/admin/src/pages/forms/workflows/*`, `apps/server/src/services/workflow/definitions.ts`
- İş: grafik editör, palet, inspector, atama ve SLA editörleri, taslak/yayın/versiyon, denetim paneli.
- Kabul kriterleri: E2E: Altı adımlı akış koşul, iki paralel kol, birleşme ve bitiş adımıyla yönetim arayüzünden kurulur ve yayımlanır. Yayımlanmış grafik geçmişten açılır. Dal seçicisi kayıtlı adımları gösterir.

### P6-T09a — Formdaki akış taslaklarını yönet
- [x] Durum
- Bağımlılık: P6-T01a, P6-T03a
- Referans: §2.11, ADR 0736
- Dosyalar: `apps/server/src/services/workflow/definitions.ts`, HTTP uçları, SDK istemcisi, `apps/admin/src/pages/forms/workflows` ve PostgreSQL testi
- Kabul kriterleri: Kuruluş ve form kapsamında taslak listelenir, oluşturulur ve kayıt sürümüyle güncellenir. Taslak kaydı yayımlanmış tanımı değiştirmez. Başka form ve yetkisiz üye erişimi reddedilir. Form ayrıntısından taslak listesi açılır, ad ve temel ayarlar kaydedilir.

### P6-T09b — Etkin adım kataloğunu ve başlangıç paletini göster
- [x] Durum
- Bağımlılık: P6-T02, P6-T09a
- Referans: §2.11 ve ADR 0737
- Dosyalar: `apps/server/src/services/workflow/catalog.ts` ve akış tasarımcısı
- Kabul kriterleri: Yalnız kuruluşta etkin adım türleri gösterilir. Taslağa seçilen adım varsayılanıyla eklenir ve kaydedilir. Alan seçenekleri ham yanıt taşımaz.

### P6-T09c — Seçili adımın ayarlarını düzenle
- [x] Durum
- Bağımlılık: P6-T09b
- Referans: §2.11 ve ADR 0738
- Dosyalar: `apps/admin/src/pages/forms/builder-modules.ts` ve akış tasarımcısı
- Kabul kriterleri: Etkin builder eklentisinin denetçisi ad, görünürlük ve tür ayarlarını taslakta değiştirir. Yükleme hatasında mevcut taslak kullanılabilir. Kayıt sonrası düzenleme tekrar açılır.

### P6-T09d — Grafikte akış bağlantılarını düzenle
- [x] Durum
- Bağımlılık: P6-T09c
- Referans: §2.11 ve ADR 0739
- Dosyalar: `packages/builder-react/src/logic-graph/*` ve akış tasarımcısı
- Kabul kriterleri: Bir adım başka bir adıma veya bitişe bağlanır. Sonuç, koşul ve sıra taslağa kaydedilir. Başlangıç seçimi ve adım konumları çalışır. Mevcut katmanlı düzen kullanılır.

### P6-T09e — Akış grafiğini doğrula ve sürümle
- [x] Durum
- Bağımlılık: P6-T09d
- Referans: §2.4, §2.11 ve ADR 0740
- Dosyalar: `apps/server/src/services/workflow/{validation,definitions}.ts`, yönetimden yayın ve bütünleşme testi
- Kabul kriterleri: Hatalı grafik ve ifade yayımlanamaz. Geçerli tanım eşzamanlı taslak değişikliğini ezmeden değişmez sürüme dönüşür. Yayın denetimi ekranda görünür.

### P6-T09f — Üye, rol ve yanıt durumlarını etiketleriyle seç
- [x] Durum
- Bağımlılık: P6-T09e, P6-T04a
- Referans: §2.3 ve ADR 0748
- Dosyalar: akış kataloğu, SDK ve eklenti denetçileri
- Kabul kriterleri: Etkin üye aranır ve görünen adıyla seçilir. Rol veya yanıt durumu görünen etiketten seçilebilir. Kaydet ve yeniden açınca seçim korunur. Başka kuruluşun üyeleri görünmez.

### P6-T09g — Yayımlanmış akış sürümlerini incele
- [x] Durum
- Bağımlılık: P6-T09e
- Referans: §2.11 ve ADR 0757
- Dosyalar: akış tanım rotaları, istemci SDK, akış tasarımcısı ve bütünleşme testleri
- Kabul kriterleri: Yayımlanmış sürümler yeniden eskiye sayfalanır. Seçili sürümün grafiği taslaktan bağımsız görüntülenir. Form ve yönetim yetkisi denetlenir.

### P6-T09h — Geçiş koşullarını form alanlarıyla oluştur
- [x] Durum
- Bağımlılık: P6-T09d, P6-T09f
- Referans: §2.11 ve ADR 0758
- Dosyalar: akış kataloğu, ortak ifade editörleri, bağlantı düzenleyicisi
- Kabul kriterleri: Etkin yayın alanı ve işlevleri ifade menüsünden seçilir. Karşılaştırma görsel editörden oluşturulur ve taslağa kaydedilir. WFX ifadesi elle düzenlenebilir, yayın denetimi değişmez.

### P6-T09i — İş akışını geçmişiyle arşivle
- [x] Durum
- Bağımlılık: P6-T09a, P6-T09e, P6-T09g, P6-T03e
- Referans: §2.11, `07 §4.9`, ADR 1220
- Dosyalar: iş akışı sunucu rotaları ve tetikleyicileri, olay kataloğu, SDK, akış tasarımcısı, dil dosyaları, PostgreSQL ve tarayıcı testleri
- Kabul kriterleri: Yönetim yetkisi ve güncel ETag ile akış arşivlenir, işlem bir kez kaydedilir. Arşiv yeni elle ve otomatik çalıştırmaları engeller. Önceden başlatılan çalışma tamamlanır, yayınlar ve taslak okunabilir kalır. Tasarımcı onay ister ve arşivlenen akışı salt okunur gösterir.
- Doğrulama: Dokuz PostgreSQL testi, dört kanıt raporu testi, Chromium arşivleme senaryosu ve genel doğrulamada 3.010 test geçti.

### P6-T09j — Kayıt ve yayın sırasında yapılan akış düzenlemelerini koru

- [x] Durum
- Bağımlılık: P6-T09a, P6-T09e
- Referans: §2.11, `07 §4.9`, ADR 0736, ADR 0740, ADR 1647
- Dosyalar: iş akışı düzenleyicisi, dil dosyaları ve Chromium testi
- Kabul kriterleri: Gecikmiş kayıt ve yayın yanıtları arada düzenlenen adımları değiştirmez. Tasarımcı kaydedilmemiş değişiklikleri gösterir. Sonraki kayıt sunucunun yeni ETag'ini ve yeni düzenlemeyi gönderir. Yayımlanan sürümün numarası doğru kalır.
- Doğrulama: Düzeltme öncesi iki Chromium provasında adım adı ve bağlantı düzenlemeleri geri alındı. Düzeltme sonrası üç tarayıcı senaryosu geçti. Gecikmiş yanıtlarda düzenlemeler kaldı, sonraki istek yeni ETag'i kullandı ve yayın bildirimi sürüm 1'i gösterdi. Dokuz PostgreSQL akış sınaması ve yönetim paketi derlemesi geçti. Güncel yönetim varlıklarıyla Compose tarayıcı provasında altı adımlı akış yayımlandı ve sürüm geçmişi açıldı.

### P6-T10 — Simülasyon
- [x] Durum
- Bağımlılık: P6-T09
- Referans: §2.11
- Dosyalar: `packages/workflow-engine/src/simulate.ts`, akış editörü ve `apps/server/src/services/workflow/simulate.ts`
- İş: yan etkisiz efekt yürütücüsü, karar seçimi, sahte saat, zaman çizelgesi.
- Kabul kriterleri: Simülasyon sırasında hiçbir e-posta, webhook veya DB yazımı (run tabloları dahil) olmaz.

### P6-T10a — Akış motoru için yan etkisiz simülasyon çekirdeği
- [x] Durum
- Bağımlılık: P6-T09
- Referans: §2.11 ve ADR 0761
- Dosyalar: `packages/workflow-engine/src/simulate.ts` ve koşum testleri
- Kabul kriterleri: Aynı tanım, kararlar, saat ve girdiler aynı zaman çizelgesini üretir. Paralel dallar normal motor ile birleşir. Test saati gelmeden zamanlayıcı çalışmaz. Simülasyon motoru kalıcı işlem ve sağlayıcı bağımlılığı almaz.

### P6-T10b — Akış taslağını örnek veriyle dene
- [x] Durum
- Bağımlılık: P6-T10a
- Referans: §2.11 ve ADR 0762
- Dosyalar: `apps/server/src/services/workflow/simulate.ts`, akış editörü ve SDK
- Kabul kriterleri: Yönetici elle veya aynı forma ait örnek yanıttan simülasyon başlatır. İnsan adımı için bekletme veya otomatik onay seçer. Saati ileri alıp adım zamanlarını ve örnek efektleri görür. Simülasyonda çalışan iş veya gönderim oluşmaz.

### P6-T11 — Takip sayfası
- [x] Durum
- Bağımlılık: P6-T03
- Referans: §2.10
- Dosyalar: `apps/runtime/src/tracking/*`, `apps/server/src/services/workflow/tracking.ts`
- İş: token üretimi, sayfa, `showSteps` davranışları, düzeltme linki.
- Kabul kriterleri: `public: false` adımlar ve onaycı adları sayfada görünmez.
- Doğrulama: Gönderim makbuzu, e-posta bağlantısı, görünür adımlar ve özel düzeltme yönlendirmesi bütünleşme ve tarayıcı testlerinde geçti.

### P6-T11a — Yanıt sahibine kapsamlı takip bağlantısı ver
- [x] Durum
- Bağımlılık: P6-T03h, P6-T09e
- Referans: §2.10 ve ADR 0765
- Dosyalar: takip ucu, yanıt makbuzu, çalışma zamanı uygulaması ve migration
- Kabul kriterleri: Yalnız etkin takipli yayımlanmış akışa sahip formda makbuz bağlantı verir. Aynı gönderimin yeniden oynatımı aynı bağlantıyı verir. Sayfa yanıt numarası, tarih ve güncel durum etiketi gösterir. Silinmiş, anonim ve kapsam dışı yanıtlar açılmaz.

### P6-T11b — Takip bağlantısında kamuya açık adımları göster
- [x] Durum
- Bağımlılık: P6-T11a
- Referans: §2.10 ve ADR 0766
- Dosyalar: takip sorgusu, akış ayarları ve takip arayüzü
- Kabul kriterleri: Yalnız çalıştırmanın sabit yayınında `public: true` olan adımlar görünür. `none` zaman çizelgesi vermez, `public` tamamlanmış adımları verir, `all` etkin açık adımları da ekler. Onaycı, girdi ve sonuç yükü yanıtta yer almaz.

### P6-T11c — Doğrulanmış alındı e-postasında takibi paylaş
- [x] Durum
- Bağımlılık: P6-T11a
- Referans: §2.10 ve ADR 0767
- Dosyalar: alındı bildirimi şablonu, gönderim işleyicisi ve bütünleşme testi
- Kabul kriterleri: Yalnız doğrulanmış alıcıya etkin takip bağlantısı eklenir. Bağlantı aynı yanıt makbuzuyla eşleşir. Açık adres veya takip anahtarı olay verisine yazılmaz.

### P6-T11d — Takip sayfasından özel düzeltme e-postasına yönlendir
- [x] Durum
- Bağımlılık: P6-T11b, P6-T11c, P6-T04e
- Referans: §2.10, 07-api §4.9 ve ADR 0771
- Dosyalar: takip sorgusu, katılımcı arayüzü ve bütünleşme testi
- Kabul kriterleri: Yalnız açık ve yayınında görünür izinli inceleme görevi olan yanıt, e-postadaki bağlantıya yönlendirir. Onaycı, alıcı, not ve düzenleme anahtarı takip sonucuna eklenmez. Görev tamamlanınca veya iptal edilince yönlendirme kaldırılır.

### P6-T11e — Bağlantı ekranı yüklenemediğinde yeniden açmayı sağla
- [x] Durum
- Bağımlılık: P6-T11d
- Referans: §2.10, `07 §4.9`, ADR 1189, ADR 1540
- Dosyalar: katılımcı uygulamasının bağlantı girişleri ve paketli tarayıcı provası
- Kabul kriterleri: Takip, harici onay ve belge doğrulama bağlantıları, sayfa kodu yüklenirken yerelleştirilmiş durum bildirir. Sayfa modülü yüklenemezse yeniden yükleme eylemi görünür ve aynı bağlantıyı açar. Yenileme öncesi takip, onay veya doğrulama isteği gönderilmez. Katılımcı paketinin kalite hedefi karşılanır.
- Doğrulama: Eski paket yükleme durumu provasında durdu. Düzeltilen Compose paketinde Chromium, geciktirilip kesilen takip, harici onay ve belge doğrulama modüllerinden özgün adreslere döndü. 50 alanlı mobil prova 115.814 bayt gzip ve 759 ms ortanca LCP ölçtü.

### P6-T11f — Aynı sekmedeki takip ve onay bağlantılarını güncelle
- [x] Durum
- Bağımlılık: P6-T11e
- Referans: §2.10, `07 §4.9`, ADR 1188, ADR 1189, ADR 1541
- Dosyalar: katılımcı bağlantı girişleri ve paketli tarayıcı provası
- Kabul kriterleri: Adres parçası değiştiğinde önceki yanıt veya onay içeriği kaldırılır ve güncel bağlantı okunur. Geçmiş gezinmesi geçerli bağlantıyı yeniden açar. Önceki bağlantının karar taslağı yeni bağlantıya taşınmaz. Gezinme mutasyon yapmaz. Yoldan okunan eski bağlantılar çalışmaya devam eder.
- Doğrulama: Eski paket adres değiştikten sonra önceki takip yanıtını göstermeye devam etti. Düzeltilen Compose paketinde Chromium, yeni takip ve harici onay adreslerinde önceki içeriği gizledi. Geri gezinme özgün bağlantıları açtı, yorum geri gelmedi ve satın alma akışı ancak açık onaydan sonra tamamlandı. 50 alanlı mobil prova 115.916 bayt gzip ve 757 ms ortanca LCP ölçtü.

### P6-T12 — Inbox entegrasyonu
- [x] Durum
- Bağımlılık: P6-T03
- Referans: `phase-3 §2.7`
- Dosyalar: `apps/admin/src/pages/inbox/workflow-tab.tsx`
- İş: submission detayında run zaman çizelgesi, aktif görevler, iptal, elle başlatma, adımdan yeniden deneme; inbox filtrelerine "akış durumu" ve "bekleyen adım".
- Kabul kriterleri: Filtre "Bekleyen adım = Müdür onayı" doğru sonuç verir.
- Doğrulama: Paketlenmiş Chromium senaryosu bekleyen adım filtresini doğruladı. Çalıştırma zaman çizelgesi, iptal ve yeniden deneme için kapsam testleri geçti.

### P6-T12a — Yanıtta çalıştırma zaman çizelgesini göster
- [x] Durum
- Bağımlılık: P6-T03h, P6-T03i
- Referans: §2.5, `phase-3 §2.7` ve ADR 0760
- Dosyalar: çalışma ayrıntı rotası, istemci SDK, yanıt kutusu, bütünleşme testi
- Kabul kriterleri: Yayımlanmış adım adlarıyla tamamlanma ve bekleme zamanı açılır. Başka kuruluş ve çalışma alanındaki çalıştırma okunamaz. Adım girdileri, çıktı verileri ve ham hatalar dönmez.

### P6-T12b — Yanıtları akış durumu ve bekleyen adımla filtrele
- [x] Durum
- Bağımlılık: P6-T12a, P6-T09
- Referans: `phase-3 §2.7` ve ADR 0764
- Dosyalar: yanıt liste rotası, yönetim SDK ve yanıt kutusu
- Kabul kriterleri: Etkin kuruluşun aynı formundaki çalıştırmalar durum ve bekleyen adım seçimine uyar. Birlikte seçilen ölçütler aynı çalıştırmada sağlanır. Sonraki sayfa aynı filtreye bağlıdır. Akış yönetim yetkisi olmayan üyeye adım seçenekleri gösterilmez.

### P6-T13 — Çıkış kapısı E2E senaryosu
- [x] Durum
- Bağımlılık: P6-T01…P6-T12
- Referans: §4
- Dosyalar: `apps/admin/test/e2e/workflow.e2e.ts`
- İş: Satın alma tutarı 10.000 üstündeyse veri setindeki etkin üye ve yayımlanmış dış adres paralel onay verir. Diğer tutarlarda tek onay yeterlidir. Üye düzeltme ister, doğrulanmış alıcı yanıtı günceller ve üye yeniden karar verir. Onayın ardından özel PDF üretilir, `set-status` ile yanıt kapanır ve takip sayfasına yansır. Sekiz iş saatlik SLA ve eskalasyon sanal saatle doğrulanır. Bkz. [ADR 0794](../../adr/0794-workflow-exit-approval-scope.md).
- Kabul kriterleri: Senaryo 10 koşuda kararlı.
- Doğrulama: Mailpit ve özel Chromium hizmetiyle on yanıt, beş düzeltme ve on özel PDF tamamlandı. Sanal saatli PostgreSQL sınaması sekiz iş saati ve eskalasyon tekrarını doğruladı.

### P6-T13a — Satın alma tutarı, paralel onay ve takip
- [x] Durum
- Bağımlılık: P6-T03, P6-T04, P6-T05, P6-T06b, P6-T08, P6-T11
- Referans: §2.3, §2.6, §2.9 ve P6-T13
- Dosyalar: `apps/admin/test/e2e/workflow.e2e.ts`, `deploy/smoke-browser.mjs`
- Kabul kriterleri: 10 gönderimde 10.000 ve altı tek onaya, 10.000 üstü veri setinden çözülen üye ve yayımlanmış dış adresle paralel onaya gider. Her iki karar gelene kadar yüksek tutar bekler. Ziyaretçinin bağlantıyı açması karar üretmez. Onaydan sonra yanıt kapanır ve takip sayfası yeni durumu gösterir.
- Paketleme provası akışın tamamlanmasını, takip durumunu ve üyenin kalan görevlerini ayrı adımlar olarak denetler. Hata, ilgili adımı ve son okunan durumun beklenen değere ulaşıp ulaşmadığını bildirir.

### P6-T13b — Sekiz iş saati ve eskalasyon
- [x] Durum
- Bağımlılık: P6-T05c
- Referans: §2.7 ve P6-T13
- Dosyalar: `packages/postgres/src/workflow-delegation.integration.test.ts`
- Kabul kriterleri: Cuma başlayan onay için sekiz iş saatlik son tarih pazartesiye geçer. Sahte saatte zamanlayıcı, asıl son tarihi koruyarak uygun yedek üyeye bir kez görev açar. Ekleme ve yeniden atama kipleri özgün görevi beklenen durumda bırakır.

### P6-T13c — Düzeltme ve özel satın alma arşivi
- [x] Durum
- Bağımlılık: P6-T13a, P6-T13b, P6-T09d, P6-T11
- Referans: §2.5—§2.10, P6-T13 ve ADR 0774
- Dosyalar: `apps/admin/test/e2e/workflow.e2e.ts`, `deploy/smoke-browser.mjs`, `deploy/smoke.sh`, `README.md`
- Kabul kriterleri: `deploy/smoke.sh --browser-smtp-pdf` 10 yanıtta onayı, durum takibini ve özel PDF arşivini doğrular. Beş yüksek tutarda doğrulanmış alıcı güncelleme bağlantısıyla satın alma referansını değiştirir. Üye yeniden onay verir, yayımlanmış dış adres ikinci dalı kapatır. Chromium tarafından üretilen belge yalnız yetkili oturumla indirilir.

## 4. Çıkış kapısı

- [x] P6-T13 senaryosu yeşil.
- [x] P6-T01 property testleri yeşil.
- [x] Worker çökme testi (P6-T03m) yeşil.
- [x] GET aksiyon güvenliği testi (P6-T06a) yeşil.
