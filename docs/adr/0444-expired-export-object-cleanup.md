# ADR 0444 — Süresi dolmuş çıktı nesnelerinin temizliği

Durum: Kabul edildi

## Bağlam

Export sonucu yedi gün açılır. Dosya adresi kullanılamaz olduğunda özel depodaki baytların yaşam döngüsü kurulum tarafından yönetilmelidir.

## Karar

Kurulum yöneticisi `WRONGFORM_MAINTENANCE_PRUNE_EXPIRED_EXPORTS=1` ile 05:00 UTC günlük temizliği açabilir. Varsayılan kapalıdır. Yalnız aynı kuruluşun tamamlanmış export kaydına bağlı, `owner_type=export` ve `owner_id=export.id` koşullarını taşıyan, en az yedi gün önce tamamlanmış ve indirme süresi dolmuş çıktı nesnesi özel depodan kalıcı kaldırılır.

İş geçmişi ve dosya üstverisi saklanır. Dosya durumu `deleted` olur, `core.exports` kaydı ve sürenin bitiş tarihi kalır. Worker, kayıtları sınırlı gruplarda seçer ve dosyanın özel depo sürücüsünü kullanır. Kilit altında kapsamı yeniden doğrular. Depo işlemi hata verirse dosya durumu ve denetim yazısı geri alınır. Sonraki çalışma, kaldırılmış nesneyi de yeniden güvenli biçimde işleyebilir. Denetim kaydı dosya ve iş kimliklerini taşır.

## Sonuçlar

Üretilmiş çıktı baytları için sahiplik, süre ve kurulum politikası birlikte uygulanır. İş geçmişi, geçmiş indirme durumunu gösterebilir.
