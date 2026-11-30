# WrongForm — Uygulama Spesifikasyon Paketi

Bu paket, WrongForm'un AI kodlama ajanları tarafından uçtan uca kodlanabilmesi için hazırlanmış uygulama spesifikasyonudur. Repo köküne kopyalanır; ajanlar `AGENTS.md` dosyasından başlar.

## İçerik

| Dosya | Ne anlatır |
| --- | --- |
| `AGENTS.md` | Ajanların çalışma kuralları, okuma sırası, kod standartları, görev döngüsü |
| `docs/specs/00-overview.md` | Vizyon, alınmış kararlar, sözlük, kapsam |
| `docs/specs/01-architecture.md` | Micro-kernel, katmanlar, çalışma zamanı topolojisi, güven seviyeleri |
| `docs/specs/02-conventions.md` | Kod, hata modeli, ID'ler, i18n, test, git, bağımlılık politikası |
| `docs/specs/03-data-model.md` | Tüm PostgreSQL tabloları, RLS, indeksler, outbox |
| `docs/specs/04-form-schema.md` | Form şeması DSL'inin tam tip tanımı |
| `docs/specs/05-expression-language.md` | Kural ifadesi dili: gramer, tipler, fonksiyonlar, değerlendirme |
| `docs/specs/06-plugin-sdk.md` | `definePlugin`, ctx API'leri, hook ve event katalogları |
| `docs/specs/07-api.md` | REST API uç noktaları, kimlik doğrulama, hata formatı |
| `docs/specs/phases/phase-1-core.md` … `phase-8-ecosystem.md` | Her faz: hedef, tasarım, numaralı görevler, kabul kriterleri, çıkış kapısı |

## Nasıl kullanılır

1. Paketi boş repo köküne kopyala (`AGENTS.md` kökte, `docs/specs/` altında diğerleri).
2. Claude Code kullanıyorsan kökte `CLAUDE.md` oluşturup içine `@AGENTS.md` yaz; diğer ajanlar `AGENTS.md`'yi doğrudan okur.
3. Ajana şu komutla başlat: *"AGENTS.md'yi oku, ardından `docs/specs/phases/phase-1-core.md` içindeki P1-T01 görevini uygula."*
4. Her görev bitiminde ajan, faz dosyasındaki görev kutusunu işaretler ve `docs/adr/` altına gerekiyorsa karar kaydı yazar.
5. Bir fazın **çıkış kapısı** maddelerinin tamamı yeşil olmadan sonraki faza geçilmez.

## Görev kimlikleri

`P<faz>-T<numara>` biçimindedir (ör. `P3-T07`). Her görev tek bir ajan oturumunda bitirilebilecek büyüklükte tutuldu; bağımlılıkları `Bağımlılık:` satırında yazılıdır. Bağımlılığı olmayan görevler paralel ajanlara dağıtılabilir.

## Değişiklik yönetimi

Spesifikasyon yaşayan bir belgedir. Uygulama sırasında bir spesifikasyonun yanlış ya da eksik olduğu anlaşılırsa ajan kodu "doğru bildiği şekilde" yazmaz; önce ilgili spec dosyasını günceller, değişikliği `docs/adr/NNNN-baslik.md` olarak kaydeder, sonra kodu yazar.
