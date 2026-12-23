# ADR 1678: Eski yayınları uyumlu yerleşik eklenti sürümüyle çalıştır

Durum: Kabul edildi

## Bağlam

Yayın, kullandığı eklentilerin sürümünü `pluginLock` içinde saklar. ADR 0318 başka sürümdeki kodun çalışmasını yasaklar. 0.9.0'dan adaya Helm provası bunun sonucunu gösterdi: `core-fields` 0.33.0'dan 0.34.0'a geçince önceden yayımlanmış form `503 plugin.unavailable` verdi. Proje sahibi 2026-12-23'te yerleşik eklentiler için uyumlu sürümü seçti.

## Karar

- `trust: core` eklentinin kurulu sürümü, yayındaki sürümle aynı ana sürümde ve ondan yeniyse yayını çalıştırır. Kural `0.x` sürümlerinde de geçerlidir. Ön sürüm ve derleme etiketi taşıyan sürümler birebir eşleşir.
- `trust: platform` eklentide birebir eşleşme sürer. Bu kararla ADR 0318 ve 1591 yalnız yerleşik eklentiler için değişir.
- Karar kernel'de doğrulanmış manifestten verilir. Güncel aday özeti ve kuruluş etkinliği yine aranır. Sunucu motoru, uzak katkılar, tarayıcı modülleri, sorgu kataloğu ve yönetim önizlemesi aynı `runsPublishedPlugin` kuralını kullanır.
- Yayındaki `typeVersion` kurulu tiple eşleşmezse motor formu yine reddeder. Şema ve `pluginLock` değiştirilmez.

## Sonuçlar

- Yerleşik eklenti güncellemesi yayımlanmış formları durdurmaz. Eski yayın yeni eklenti koduyla çalışır.
- Yerleşik eklentide kırıcı değişiklik yeni ana sürüm ister. Alan tipi sürümü artarsa etkilenen formlar yeniden yayımlanır ve sürüm notunda duyurulur.
- Yükseltmeden sonra yayımlanan form, daha eski imaja dönüldüğünde yanıt almaz.
