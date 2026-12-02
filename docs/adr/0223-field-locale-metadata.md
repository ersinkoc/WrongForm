# 0223 — Alanlara yerelleştirme kaydını aktar

Durum: Kabul edildi

## Bağlam

Telefon ve adres eklentileri ülke verisini dinamik olarak kullanır. Motor ile tarayıcı aynı katkıların görüldüğü sabit bir kayda ihtiyaç duyar.

## Karar

- Alan çalışma bağlamı, host'un etkin katkılardan oluşturduğu isteğe bağlı salt okunur kayıt alır. Normalizasyon, doğrulama ve React alan denetimi aynı kayıtla çalışır. Kayıt WFX kapsamının dışındadır.
- Telefon metadatası `locales.registerPhoneMeta` katkısıyla gelir. Ülke başına aynı kayıt içinde `locale-<ülke>` önceliklidir. Ardından `locale-en` ve alfabetik eklenti kimliği kullanılır.
- SDK, ülke kodunu, arama kodunu, ulusal biçimi ve isteğe bağlı arama önekini ortak veri şemasıyla doğrular. Tarayıcı ve sunucu seçili ülke kayıtlarını aynı yardımcıyla oluşturur.
- Taslak motoru tenant'ın etkin eklenti kayıtlarını kullanır. İstemci donmuş kayıtla yerel numaraları işler. Ülke seçimi açılmamış telefon alanları uluslararası biçimi kabul eder.

## Sonuçlar

Ülke metadatası form verisine eklenmez. Çekirdek motor ülke ve telefon tiplerinden bağımsız kalır.
