# ADR 0763 — Başarısız akış adımını yeniden deneme

Durum: Kabul edildi

## Bağlam

İşçi, dört giriş denemesinde de iç adım hata verirse çalıştırmayı kapatır. Uygulama sorunu giderildiğinde yetkili kullanıcı aynı adımdan devam etmek istiyor.

## Karar

Tek etkin token ve sıfır paralel dal varken iş istisnasıyla kapanan çalıştırma, aynı yayın ve önceki adım geçmişiyle yeniden denenebilir. Motor yeni token ve yeni giriş zamanı verir. Yetkili kullanıcı kaynak yanıtın çalışma alanında deneme ister. Çalıştırma kilidi, yeni iş ve denetim olayının tek işlemde yazılmasını sağlar.

## Sonuçlar

Eski iş teslimleri yeni token için etkisiz kalır. Önceki çıktı ve geçmişler saklanır. Paralel ve bekleyen zamanlayıcı hataları daha sonra kendi kurtarma davranışını alır.
