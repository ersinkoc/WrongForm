# 0172 — Saat alanı

Durum: Kabul edildi

## Bağlam

Saat alanı form yanıtlarında gün içindeki saati saklar. Form oluşturucu sınırları ve dakika adımını belirleyebilir.

## Karar

`core-fields/time` değeri 24 saatlik `HH:mm` metni olarak saklar. Alt ve üst sınır dahildir. Alt sınır üst sınırı aşamaz. Dakika adımı 1–1.440 arasındadır ve alt sınırdan, alt sınır yoksa 00:00'dan başlar.

Çalışma zamanı yerleşik klavye ve mobil giriş desteği olan saat denetimini kullanır. Alan tipi aynı aralık ve adım denetimini paylaşılan doğrulamada uygular.

## Sonuçlar

Tasarım, önizleme ve dışa aktarma aynı saat değerini kullanır.
