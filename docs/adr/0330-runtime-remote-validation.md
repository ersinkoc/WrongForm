# ADR 0330 — Uzak doğrulamayı ilgili doldurma alanında göster

Durum: Kabul edildi

## Bağlam

Uzak sonuç, alan değeri ve kural parametreleri hâlâ aynıysa geçerlidir. Eski istek, daha yeni bir yanıtın hatasını veya görünürlüğünü değiştirebilir.

## Karar

Bootstrap, yayının kullandığı sunucu doğrulayıcı kimliklerini taşır. Runtime yalnız açık ve etkin alanlardaki bu kuralları izler. Dolu alanın isteği 300 ms bekler. Değer veya parametre değişirse önceki istek iptal edilir. Sonuç, oluşturulduğu istekle motorun güncel isteği eşleştiğinde uygulanır.

Kontrol sürerken alan yanında durum duyurulur. Geçersiz sonuç ve bağlantı hatası alan mesajlarına yansır. Bağlantı hatası yeniden denenebilir. Dolduran başka bir alanda yazarken odak kaydırılmaz. Geçiş denendiğinde mevcut wizard odak kuralı uygulanır. Sorunlar giderilince adımın hata duyurusu kapanır. Pointer ile adım düğmesine basıldığında alan odağı tıklama tamamlanana kadar korunur.

## Sonuçlar

Geç gelen sonuç başka bir değeri doğrulamaz. Açık adım, taslak ve e-posta devamı aynı engine girdilerini kullanır.
