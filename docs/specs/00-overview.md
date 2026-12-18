# 00 — Genel bakış

## 1. Ürün

WrongForm, şirketlerin her türlü formu (başvuru, talep, anket, denetim, sözleşme ön bilgisi) **AI ve sürükle-bırak** ile kurduğu, **loginsiz public URL** ile doldurttuğu, gelen veriyi **onay akışlarından** geçirip **A4 belge** olarak arşivlediği, **MIT lisanslı, self-hosted, multi-tenant** bir platformdur.

Konumlandırma: anket aracı değil, kurumsal e-form, belge ve süreç dijitalleştirme platformu. Hedef pazar global; ülkeye özel her şey (kimlik numaraları, adres formatları, ödeme ve e-imza sağlayıcıları, yasal metinler) ülke paketleri olarak gelir.

## 2. Alınmış kararlar

| # | Konu | Karar |
| --- | --- | --- |
| D1 | Lisans | MIT |
| D2 | Çalışma adı | WrongForm (npm scope `@wrongform`) |
| D3 | Kiracı modeli | Multi-tenant; tek DB + Postgres RLS; enterprise için tenant başına ayrı DB seçeneği (Faz 7) |
| D4 | Doldurma | Her form bir URL; dolduranlar login olmaz |
| D5 | Builder | Sürükle-bırak ve AI aynı command bus üzerinde |
| D6 | Ortak düzenleme | Canlı, çok kullanıcılı; sunucu otoriteli operasyon sıralaması (CRDT yok) |
| D7 | Gönderim sonrası | Onay akışları ürünün içinde (workflow motoru) |
| D8 | Pazar | Global; ülke paketleri eklenti olarak |
| D9 | Mimari | Micro-kernel; event + hook + contribution; birinci parti özellikler de eklenti |
| D10 | Eklenti kurulumu | Sadece platform admin kurar; tenant'lar etkinleştirir ve ayarlar; tenant'ların kendi küçük script'leri QuickJS-WASM sandbox'ta çalışır |
| D11 | Dil ve arayüz | TypeScript (strict, ESM), React, Radix UI |
| D12 | Doğrulama | `@oxog/vld` (Zod yok) |
| D13 | Bağımlılık politikası | @oxog paketleri önce; çekirdek paketlerde @oxog dışı runtime bağımlılığı yok |
| D14 | Kuyruk ve event'ler | Postgres (transactional outbox + pg-boss); Redis yok |
| D15 | PDF | Chromium (Playwright) ile HTML → PDF; mevcut PDF üzerine yerleştirme için pdf-lib |
| D16 | Kapsam | MVP değil, tam ürün; 8 faz, her faz bir çıkış kapısıyla kapanır |

## 3. Roller

| Rol | Kapsam | Yetenekler |
| --- | --- | --- |
| Platform admin | Kurulum | Tenant yaşam döngüsü, plan ve kota, eklenti kurulumu, sistem sağlığı |
| Tenant owner | Tenant | Marka, üyeler, roller, SSO, eklenti etkinleştirme/ayar, AI sağlayıcı, faturalama |
| Form editörü | Workspace | Form, blok, şablon, PDF şablonu, kural ve akış tasarımı |
| Reviewer | Form / akış adımı | Submission inceleme, durum, not, onay/red/düzeltme isteme |
| Dolduran (respondent) | Tek link | Loginsiz doldurma, draft, takip linki |
| Entegratör | API anahtarı | REST, webhook, MCP; eklenti geliştirme |

## 4. Sözlük

| Terim | Anlam |
| --- | --- |
| Tenant | Platformu kullanan şirket; verinin izolasyon birimi |
| Workspace | Tenant içinde form klasörü; yetki devri birimi |
| Form | Mantıksal form; birden çok versiyonu olur |
| FormVersion | Yayınlanmış, değiştirilemez şema anlık görüntüsü; submission'lar buna bağlanır |
| Draft (builder) | Formun düzenlenen çalışma kopyası; operasyon log'u ile tutulur |
| Node | Şemadaki her öğe: alan, section, repeat, gösterim öğesi |
| Data key | Node'un veride kullanılan okunabilir anahtarı (`spouse_name`) |
| Node id | Değişmeyen dahili kimlik (`nd_01HX...`); AI ve builder bununla konuşur |
| Expression | Kural ifadesi dili (`05-expression-language.md`) |
| Op | Builder operasyonu; şemayı değiştirmenin tek yolu |
| AccessLink | Formun doldurulduğu URL türü (public, tek kullanımlık, süreli, prefill) |
| Respondent session | Loginsiz doldurma oturumu; resume token ile sürdürülür |
| Submission | Gönderilmiş form verisi |
| Respondent draft | Gönderilmemiş, kaydedilmiş doldurma |
| Document | Bir submission'dan üretilmiş, hash'i kayıtlı PDF |
| Workflow | Gönderim sonrası süreç tanımı; WorkflowRun onun bir çalıştırmasıdır |
| Contribution | Eklentinin sisteme kaydettiği yetenek (alan tipi, sağlayıcı...) |
| Hook | Senkron, sıralı, değiştirebilen/veto edebilen genişletme noktası |
| Event | Asenkron, kalıcı, gözlem amaçlı bildirim |

## 5. Kapsam dışı

- Genel amaçlı BPM/BPMN motoru (workflow, form merkezli kalır)
- Tenant'ların tam eklenti yüklemesi (D10)
- Native mobil uygulama (runtime responsive web + PWA)
- Gerçek zamanlı çok kişili **doldurma** (ortak düzenleme sadece builder'da)
- Kendi e-imza altyapısı (sadece sağlayıcı adaptörleri)

## 6. Kalite hedefleri

| Alan | Hedef |
| --- | --- |
| Runtime ilk yükleme | 50 alanlı form, Lighthouse mobil Slow 4G profilinde üç gezinmenin ortanca LCP değeri < 2,0 sn; runtime dağıtım JS toplamı < 120.000 bayt gzip |
| Engine | 500 node'luk formda tek alan değişiminde yeniden değerlendirme < 5 ms (orta seviye dizüstü) |
| Submission | P95 kabul süresi < 300 ms (dosyasız, 100 alan, dört test oturumundan 60 gerçek gönderim). [ADR 1579](../adr/1579-measure-submission-p95-across-four-respondents.md) |
| PDF | Otomatik A4 çıktı, 5 sayfa, P95 < 3 sn (sıcak Chromium havuzu). Paketlenmiş uygulamada bir ısınma sonrası 20 belge isteğinden özel indirmeye kadar ölçülür. [ADR 1280](../adr/1280-measure-packaged-automatic-pdf-latency.md) |
| Erişilebilirlik | Runtime ve admin: WCAG 2.2 AA. Paketlenmiş altı ekranda 320 CSS pikselde belge düzeyinde yatay taşma ölçülür. [Erişilebilirlik provası](../adr/1283-audit-packaged-company-accessibility.md) · [Yeniden akış ölçümü](../adr/1559-measure-packaged-page-reflow.md) |
| Tarayıcılar | Son 2 sürüm Chrome, Edge, Firefox, Safari; iOS Safari 16+. [Paketlenmiş tarayıcı provası](../adr/1282-check-packaged-browser-flows.md) |
| Dil | Admin arayüzü başlangıçta `tr`, `en`; RTL (`ar`, `he`) runtime ve PDF'te Faz 3/4'ten itibaren |
| Ölçek (tek kurulum) | 1.000 tenant, 100.000 form versiyonu, 50M submission; app ve worker yatay ölçeklenir. [Paylaşılan veritabanı provası](../adr/1281-rehearse-shared-installation-capacity.md) |
