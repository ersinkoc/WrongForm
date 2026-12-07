# ADR 0736 — Form akışı taslak erişimi

Durum: Kabul edildi

## Bağlam

Bir formda birden çok akış olabilir. Tasarımcı geçici olarak tamamlanmamış bir akışı kaydedebilmelidir.

## Karar

Form altındaki koleksiyon ve taslak uçları, çalışma alanında `workflows:manage` yetkisini gerektirir. Taslak şekli VLD ile denetlenir, grafik kuralları yayında çalışır. Kayıtlar `If-Match` ile değişir, oluşturma mevcut tekilleştirme anahtarını kabul eder.

## Sonuçlar

Taslak değişikliği sabit yayın sürümüne dokunmaz. Eski tarayıcı sekmesi daha yeni taslağın üstüne yazamaz.
