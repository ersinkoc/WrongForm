# ADR 1295 — Kapasite provasını ayrı PostgreSQL'de çalıştır

Durum: Kabul edildi

## Bağlam

İlk 500.000 yanıtı yükleyen alan tahmini yaklaşık 77 saniye sürdü. Bu hız tüm yük boyunca korunsa mevcut iki saatlik test sınırı aşılabilir. Geliştirme PostgreSQL'i 5432 portunu kullandığında başka diskteki bir test sunucusu ayrı porttan ulaşılabilir olmalıdır.

## Karar

Kapasite provası aynı makinede ve aynı test kimlik bilgileriyle çalışan PostgreSQL'in portunu seçebilir. Port verilmezse 5432 kullanılır. Ayrı bir disk kullanıldığında alan ölçümü o diskin bağlı yolunu kullanır. İsteğe bağlı prova dört saatlik test sınırıyla çalışır.

## Sonuçlar

Geçici veritabanı aynı yordamla oluşturulur ve kapatılır. Satır sayıları, dosya alanı rezervi, yirmişer örnek ve 500 ms P95 sınırı geçerlidir.
