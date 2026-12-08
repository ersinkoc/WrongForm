# ADR 0869 — Ağ kuralını SSO ve gerçek zaman geçidine uygula

Durum: Kabul edildi

## Bağlam

Kuruluş ağ kuralı, tarayıcı tabanlı sağlayıcı girişi ve açık gerçek zaman bağlantılarının da erişimini sınırlamalıdır.

## Karar

Sağlayıcı başlamadan ve imzalı kimlikten üyelik oluşturmadan önce adresi güncel ağ listesiyle denetle. Geri çağırım denetimi kuruluş kilidinin içindedir. Gerçek zaman geçidi güvenilir TCP/vekil adresini bağlantıda belirler ve sonraki işlerden önce kuruluş politikasını yeniden okur.

## Sonuçlar

Kural değişikliği devam eden sağlayıcı girişini ve gerçek zamanlı işlemleri durdurabilir. Herkese açık form yolları normal davranışını sürdürür.
