# 0107 — CLI migration planı ve eklenti envanteri

Durum: Kabul edildi

## Bağlam

Operatör veritabanını HTTP veya worker süreçleri açılmadan hazırlayabilmelidir. Migration ve sunucu başlangıcı aynı doğrulanmış adaylara izin vermelidir.

## Karar

CLI çekirdek migration'larını çalıştırır. Kurulum dizini verildiğinde tam eklenti listesi doğrulanan kurulum kilidinden elde edilir ve sunucuyla ortak hazırlık kullanılır. Migration transaction'ı envanterdeki adayları katalog kilidi altında yeniden kontrol eder. Kurulum tamamlandı durumu sunucu girişinin başarılı başlangıcında kaydedilir.

`plugins list`, platform API'siyle aynı Postgres envanter üstverisini salt okuma yoluyla JSON olarak döndürür.

## Sonuçlar

Migration tekrarları mevcut defteri kullanır. Yeni izin isteyen eklentiler onay sonrası migration'a katılır. Operatör kurulum durumunu süreç başlatmadan inceleyebilir.
