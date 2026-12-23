# AGENTS.md — WrongForm

Bu dosya, WrongForm reposunda çalışan tüm AI kodlama ajanları (Claude Code, Gemini CLI, Copilot, Codex ve diğerleri) için bağlayıcı kurallardır. Bir görev başlatmadan önce bu dosyanın tamamını oku.

## 1. Proje tek paragrafta

WrongForm; şirketlerin AI ve sürükle-bırak ile form kurduğu, formları loginsiz public URL ile doldurttuğu, gelen veriyi onay akışlarından geçirip A4 belge olarak arşivlediği, MIT lisanslı, self-hosted, multi-tenant bir platformdur. Mimari bir **micro-kernel**'dir: çekirdek hiçbir alan tipini, ülkeyi veya sağlayıcıyı bilmez; her yetenek `@wrongform/plugin-sdk` ile yazılmış bir eklentidir. Dil tamamen TypeScript, arayüz React + Radix UI'dır.

## 2. Okuma sırası

Her yeni oturumda, görevine başlamadan önce:

1. `AGENTS.md` (bu dosya)
2. `docs/specs/00-overview.md` ve `docs/specs/02-conventions.md`
3. Görevin bulunduğu faz dosyası: `docs/specs/phases/phase-N-*.md`, özellikle görevin kendisi ve fazın "Tasarım" bölümü
4. Görevin `Referans:` satırında listelenen spec dosyaları (örn. `04-form-schema.md §3`)
5. `docs/adr/` altındaki, görevle ilgili kararlar

Spec'te olmayan bir şeyi tahmin ederek yazma. Belirsizlik varsa §6'daki "spec önce" kuralını uygula.

## 3. Altın kurallar

1. **Saf çekirdek.** `packages/kernel`, `packages/schema`, `packages/engine` ve `packages/plugin-sdk` paketlerinde `@oxog/*` dışında hiçbir runtime bağımlılığı olamaz. Node built-in modülleri sadece `kernel`'de kullanılabilir; `schema` ve `engine` tarayıcı ve sunucuda aynen çalışmak zorundadır (DOM ve Node API'si yok).
2. **Doğrulama = `@oxog/vld`.** Zod kullanılmaz. Tüm şemalar `import { v } from '@oxog/vld'` ile tanımlanır. Tip çıkarımı `v.infer<typeof X>` ile yapılır. AI'a verilen şema açıklamaları `describeSchema()`, AI'a geri dönen hata mesajları `toRetryMessage()` ile üretilir; JSON Schema gereken yerde `toJSONSchema()` kullanılır.
3. **@oxog önce.** Bir ihtiyaç için `02-conventions.md §8`'deki eşleme tablosuna bak. Bir @oxog paketi varsa o kullanılır. Pakette eksik özellik varsa etrafından dolanılmaz: eksik `docs/adr/` altında kayda geçer ve pakete eklenmesi için not düşülür.
4. **Dogfooding.** Birinci parti özellikler (alan tipleri, depolama, PDF, AI sağlayıcıları, auth...) `plugins/` altında, sadece `@wrongform/plugin-sdk`'nin public API'si kullanılarak yazılır. Bir eklenti kernel'in iç modüllerini import ederse bu bir hatadır; gereken yetenek SDK'ya eklenir.
5. **İzomorfik kural motoru.** Form kuralları istemcide ve sunucuda aynı kodla, aynı sonucu verecek şekilde çalışır. `engine` içinde `Date.now()`, `Math.random()`, ağ erişimi, global durum yasaktır; zaman `$now` olarak dışarıdan verilir.
6. **Tenant izolasyonu kutsaldır.** Tenant'a ait her tabloda `tenant_id` ve RLS politikası olur. Uygulama kodu RLS'ye güvenip `WHERE tenant_id` yazmayı bırakmaz; ikisi birlikte kullanılır.
7. **İstemciye güvenme.** Sunucu her submission'ı engine ile yeniden değerlendirir; gizli/disabled alan değerleri atılır, zorunluluklar yeniden hesaplanır.
8. **Strict TypeScript.** `any` yasak (zorunlu durumda `unknown` + daraltma). `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` açık. Sadece ESM.
9. **Test olmadan bitti sayılmaz.** Her görevin kabul kriterleri test olarak yazılır. `engine` ve `kernel` için satır kapsamı ≥ %95.
10. **Spec ile kod ayrışmaz.** Davranış değiştiren her kod değişikliği aynı commit'te ilgili spec dosyasını da günceller.

## 4. Repo haritası

```
packages/      çekirdek kütüphaneler (@wrongform/*)
apps/server    kernel'i başlatan ince kabuk (api + worker modları)
apps/admin     yönetim arayüzü (builder, inbox, workflow, analitik)
apps/runtime   form doldurma uygulaması
apps/renderer  PDF sidecar servisi (Faz 4)
apps/docs      dokümantasyon sitesi
plugins/       birinci parti eklentiler (sadece SDK ile)
integrations/  dış platform paketleri (n8n)
tooling/       CLI'lar, codeguardian kuralları, ortak tsconfig/eslint, eval ve lint araçları
docs/specs/    bu spesifikasyonlar
docs/adr/      mimari karar kayıtları
```

Ayrıntı: `docs/specs/01-architecture.md §6`.

## 5. Görev döngüsü

1. Faz dosyasından görevi seç. `Bağımlılık:` satırındaki görevler `[x]` değilse başlama.
2. Görevin `Referans:` dosyalarını oku.
3. Kabul kriterlerini önce test olarak yaz (engine, kernel, schema için zorunlu; diğerlerinde önerilir).
4. Uygula. Dosya ve paket adları spec'teki adlarla birebir aynı olmalı.
5. `pnpm verify` çalıştır: typecheck + lint + test + `codeguardian` mimari kuralları. Hepsi yeşil olmalı.
6. Faz dosyasında görev kutusunu `[x]` yap; gerekiyorsa ADR yaz.
7. Commit: `P3-T07: inbox kayıtlı görünümler` biçiminde, gövdede kısa özet.

Bir görev beklenenden büyük çıkarsa böl: faz dosyasına `P3-T07a`, `P3-T07b` olarak ekle ve ilkini bitir.

## 6. Spec önce

Spec'te bir boşluk, çelişki veya hata bulursan:

1. Kodu "makul bir tahminle" yazma.
2. İlgili spec dosyasını düzelt ya da tamamla.
3. `docs/adr/NNNN-kisa-baslik.md` yaz: Bağlam, Karar, Sonuçlar (en fazla 30 satır).
4. Sonra kodu yaz.

İnsan onayı gerektiren durumlar (lisans, dış servis seçimi, güvenlik modelinde gevşeme, veri silme davranışı) için kod yazma; ADR'yi `Durum: Önerildi` olarak bırak ve görevi `[?]` işaretle.

## 7. Yasaklar

- Zod, class-validator, yup, joi veya başka doğrulama kütüphanesi
- Redis, RabbitMQ, Kafka (kuyruk ve event'ler Postgres üzerinde)
- `eval`, `new Function`, `vm` modülü (sandbox dışında); expression dili kendi parser'ıyla çalışır
- Engine içinde regex'i kullanıcı girdisinden doğrudan derlemek (bkz. `05-expression-language.md §7`)
- Tenant verisini log'a düz yazmak; PII alanları log'da maskelenir
- Public bucket, imzasız dosya URL'si
- Bir eklentinin başka bir eklentinin Postgres schema'sına erişmesi
- Global mutable singleton (kernel'in service registry'si dışında)
- `console.log` (yerine `@oxog/log` tabanlı `ctx.log`)

## 8. Paralel ajanlar

Aynı fazın bağımlılığı olmayan görevleri ayrı ajanlara verilebilir. Çakışmayı önlemek için her ajan sadece görevinde listelenen `Dosyalar:` altında yazar; ortak bir dosyaya (ör. event kataloğu) ekleme gerekiyorsa en sona ekler ve rebase sırasında birleştirir. Çoklu ajan koordinasyonu için `@oxog/imece` kullanılabilir.

## 9. Komutlar

```
pnpm install
pnpm dev            # postgres (docker) + server + admin + runtime, hot reload
pnpm verify         # typecheck + boyut + lint + test + codeguardian
pnpm test --filter @wrongform/engine
pnpm db:migrate     # çekirdek + etkin eklenti migration'ları
pnpm db:reset       # sadece geliştirme ortamında
pnpm plugin:new     # tooling/create-wrongform-plugin
```
