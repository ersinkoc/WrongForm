# 0018 — Dış kaynak sonuçları

Durum: Kabul edildi

## Bağlam

Seçenek ve uzak doğrulama istekleri form alanlarına bağlıdır. Dış işlem sürerken alanlar veya repeat kapsamı değişebilir.

## Karar

Engine güncel istek parametrelerini dışarı verir ve sonuçları aynı alan yolu ve istek bağlamıyla eşleştirir. Seçeneklerin kaynak ve görünüm hücreleri ayrıdır. Uzak sonuç etkin değer veya parametre değiştiğinde geçersizleşir.

## Sonuçlar

Form motoru ağ işlemi yapmaz. Arayüz eski sonuçları uygulamadan yeni seçenekleri gösterebilir. Gönderim yalnız güncel uzak doğrulama sonucunu kabul eder.
