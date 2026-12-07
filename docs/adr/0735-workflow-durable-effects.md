# ADR 0735 — Akış efektlerinin kalıcı yazımı

Durum: Kabul edildi

## Bağlam

Bir adımın ilerlemesi görev, bekleme veya işçi çağrısı üretebilir. Bu etkiler durumla birlikte kaydedilmelidir.

## Karar

Görev ve abonelik kuruluş kapsamındaki işlemde yazılır. Adım çağrısı ve zamanlayıcı, aynı işlemde iç outbox komutu olur. Tamamlama ve hata kapanış olayları durumla birlikte yazılır. İptal edilen token'ın açık görevleri ve abonelikleri seçili çalıştırmada kapatılır.

## Sonuçlar

Her işçi işi token kimliğini taşır. İç komutlar yanıt değerlerini, alıcıyı veya sırrı içermez; işçi yetkili kapsamdan yükler.
