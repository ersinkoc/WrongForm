# ADR 0592 — Yanıt AI gizlilik sınırı

Durum: Kabul edildi

## Bağlam

Yanıt verisindeki PII, model sağlayıcısına taşınmadan önce kuruluşun belirlediği ilkeye göre işlenmeli. Metin yer tutucuları görüntüdeki bilgiyi maskeleyemez.

## Karar

Etkin maskeleme ve engelleme, sunucu kaynaklı yapılandırılmış yanıt kapsamını ve `ai-pii-guard` sonucunu gerektirir. Koruyucu hassas değerleri ve aynı metnin mesajlar, araç açıklamaları ve şema değerlerindeki görünümlerini işler. Sağlayıcı yalnız hazırlanmış isteği alır.

Maskelenemeyen görseller maskeleme kipinde yalnız doğrulanmış yerel modele gönderilebilir. Engelleme kipi sınıflandırılmamış görselleri reddeder. Maskeli çıktı 256 KiB'lık sınırlı bekletmede birleştirilir. İstek eşlemesiyle sunucuda açılan içerik metin ve araç argümanlarıyla sınırlıdır.

## Sonuçlar

Kural birincil ve yedek üretim girişlerine uygulanır. Kuruluş mevcut AI ayarlarından kipi değiştirebilir. Mevcut kurulumlarda koruyucu Eklentiler sayfasından etkinleştirilebilir.
