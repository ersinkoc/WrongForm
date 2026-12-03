# ADR 0362 — Yayımlanmış yanıtın sunucuda hesaplanması

Durum: Kabul edildi

## Bağlam

Tarayıcıdaki form motoru, kullanım kolaylığı için değerleri yerelde değerlendirir. Sunucu aynı formun yayın sürümüne bağlanır ve yanıtı bağımsız hesaplar.

## Karar

Gönderim motoru, oturumun kilitlediği yayın şemasını ve etkin eklentilerin sabit sürümünü yükler. Sunucu, eklentilerin alan şemalarını, normalizasyon, doğrulama ve ifadelerini aynı motor API'sine verir. İstemcinin gönderdiği cevaplar, sunucudaki kilitli başlangıç ve doğrulama değerleriyle birleştirilir. Kilitli değerin yokluğu `null` olarak uygulanır.

Motor `mode: 'submission'` ile ilk görünür sayfadan rotayı yeniden hesaplar. `collectSubmission()` yalnız rotadaki etkin ve görünür alanları kalıcı yanıt için üretir. Oturum saati, dil ve bağlantı bağlamı sunucudan gelir.

## Sonuçlar

Bir yayın, sunucuda kendi katkılarıyla sınanabilir. Üretilen form değerleri ham istekten ayrı doğrulanmış kayıt olarak kullanılabilir.
