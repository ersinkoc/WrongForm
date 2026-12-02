# ADR 0260 — Seçenek satırı değiştiğinde odak

Durum: Kabul edildi

## Bağlam

Seçenek kaldırıldıktan sonra bir sonraki kareye ertelenen odak, kullanıcının hemen geçtiği sayı alanından geri dönebiliyor. Ardından yazılan rakam seçenek etiketine eklenebiliyor.

## Karar

Ekleme veya silme sırasında hedef seçenek kimliği kaydedilir. React DOM değişikliğini tamamladığında layout effect tek kez odağı uygular. Hedef satır kalmadığında ekleme düğmesi odaklanır.

## Sonuçlar

Bir sonraki denetime geçildikten sonra sıraya alınmış odak kalmaz. Seçeneklerin kimliği ve kaydetme işlemi aynı kalır.
