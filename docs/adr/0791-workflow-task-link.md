# ADR 0791 — Üye bildiriminden doğrudan görev

Durum: Kabul edildi

## Bağlam

Bir görev linki, yetkili üyenin yanıtın içindeki karar formuna ulaşmasını kolaylaştırmalıdır.

## Karar

Görev e-postası ve zil bağlantısı hedef görev kimliğini içerir. Yanıtın görev sekmesi açılır ve mevcut yetkili listede aynı açık görev bulunursa karar denetimi odaklanır. Karar olağan oturum, rol ve CSRF denetiminden geçer.

## Sonuçlar

Kapanan veya yeniden atanan görev eski bağlantıdan yetki kazanmaz. Mevcut normal yanıt ve Geçmiş bağlantıları kendi sekmelerini kullanır.
