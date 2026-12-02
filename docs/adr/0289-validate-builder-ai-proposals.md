# ADR 0289 — AI önerisini taslak kopyasında denetle

Durum: Kabul edildi

## Bağlam

Sağlayıcı araç argümanlarını parçalı akıtır. Biçime uygun bir işlem de formda geçersiz bir hedefe veya yanlış WFX kuralına gidebilir.

## Karar

En çok üç model yanıtı değerlendirilir. Bir öneri `propose_changes` aracının tek çağrısıdır. Aracın JSON'u doğrulanır, geçici kimlikler çözülür ve ops sırayla taslağın kopyasında yürütülür. Etkin katalogla statik form ve WFX denetimi yapılır. Hatalar kısa geri bildirimle sonraki denemeye gider. Sağlayıcı çağrısı gateway'in kota ve iptalini kullanır. Yanıt 4.096 çıkış tokenı ister ve bir denemenin gelen metni ile araç argümanları 256 KiB ile sınırlıdır.

Tamamlanan öneri kaynak revizyon, özet, normal AI işlemi ve önizleme şeması taşır. Sohbet, değişiklik önermeden metin akıtabilir. İptal ilk deneme de dahil yeni çağrıyı engeller. Sağlayıcıdan gelen ham hata ve bozuk argümanlar ekrana yansımaz.

## Sonuçlar

Öneri üretiminde taslak ve geçmiş yazılmaz. Düzenleyici kabul ettiğinde normal sürümleme ve geri alma yolunu kullanır.
