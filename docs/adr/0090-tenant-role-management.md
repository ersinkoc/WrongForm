# 0090 — Tenant rol yönetimi

Durum: Kabul edildi

## Bağlam

Tenant yöneticileri özel roller oluşturur ve değiştirir. Üyelik ve çalışma alanı yetkileri rol kimliğine bağlıdır.

## Karar

Rol uçları tenant RLS kapsamını ve açık tenant koşulunu birlikte kullanır. Yazımlar, tenant etkinken aktörün güncel rol yönetimi iznini ve doğrudan tenant izin sınırını denetler. Sistem rolleri salt okunur. Özel rol değişimleri ETag ile sürümlenir ve outbox olayıyla birlikte commit edilir.

DELETE yalnız kullanılmayan özel rolü arşivler. Rol satırı, anahtarı ve kaldırılmış üyelik geçmişi korunur. Aktif üyelik, davet ve çalışma alanı yetkileri arşivlemeyi engeller. Rol ataması sırasında paylaşımlı satır kilidi arşiv yarışını önler.

## Sonuçlar

Yetki devri aktörün sahip olduğu tenant izinleriyle sınırlanır. Tenant başına idempotency, aynı anahtarın başka tenant üzerindeki istekleri etkilemesini önler.
