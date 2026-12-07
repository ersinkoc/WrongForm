# ADR 0701 — İlk sayfanın başlığını model yanıtında açıkça iste

Durum: Kabul edildi

## Bağlam

Yerel model, boş formdaki alanları doğru üretirken istenen ilk sayfa başlığını atlayabiliyor veya değiştiriyor.

## Karar

İlk sayfa kimliği özel olarak sınırlandırılan boş formda, model ilk sayfanın başlığını ayrı bir yanıt alanına yazar. Komut cümlesi içindeki başlığın kendisi ve özgün yazımı korunur. Başlık istenmiyorsa alan boş bırakılır. Sağlayıcı metni aynı sayfanın kanonik başlık işlemine dönüştürür. İşlem listesi istenen alanları ve ek sayfaları taşır.

## Sonuçlar

İlk sayfanın başlığı alanlardan önce oluşturulur. Sonraki sayfalar kendi işlemlerini kullanır. Normal taslak ve dil doğrulaması korunur.
