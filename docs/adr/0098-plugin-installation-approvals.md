# 0098 — Eklenti sürümlerinde kalıcı izin onayı

Durum: Kabul edildi

## Bağlam

Bir paket güncellemesinin mevcut tenant'lar için yeni yetkilerle çalışabilmesi platform yöneticisinin onayına bağlıdır. Denetim modül değerlendirmesinden ve migration'dan önce yapılır.

## Karar

Kilit dosyası ilk doğrulanmış kurulumda bildirilen izinleri onaylar ve sonraki sürümlerde üst sınır olarak kalır. Postgres aynı paket ve güven seviyesine ait onayları saklar. Değişen veya eksik paket kimliği önceki izinleri devralmaz. Aday özeti doğrulanmış manifesti ve paket adını bağlar. Onaylanan özet, o aday başarıyla açıldıktan sonra kalıcı izin listesine aktarılır.

Bekleyen aday ve bağımlıları açılış planından çıkarılır. MFA ve CSRF doğrulanan platform yazımı, yalnız güncel adayın izin listesini ve denetim olayını aynı transaction'da işler. Onay, bir sonraki açılışta migration ve giriş modülünü açar.

## Sonuçlar

Onaysız paket kodu ve migration'ı çalışmaz. Tenant yapılandırması ve kayıt ilişkileri korunur.
