# ADR 0903 — Elle kaldırmadan önce saklama kilidini denetle

Durum: Kabul edildi

## Bağlam

Formun veya gönderinin kaldırılması, açık saklama kilidi kapsamındaki veriye erişimi kesebilir.

## Karar

Form ve gönderi kaldırma uçları yetki ve revizyon denetiminden sonra uygun açık kilidi kuruluş içinde arar. Ret aynı işlemin audit kaydına yazılır. HTTP hatası işlem tamamlandıktan sonra döner.

## Sonuçlar

Açık kilit altındaki form ve gönderiler kullanılabilir kalır. İlgisiz veya bırakılmış kilitler kaldırma işlemini engellemez.
