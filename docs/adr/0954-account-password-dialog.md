# ADR 0954 — Hesap güvenliğinde parola değiştirme

Durum: Kabul edildi

## Bağlam

Hesap güvenliği geçiş anahtarlarını, doğrulama uygulamasını ve açık cihazları bir arada gösterir. Mevcut yerel parolayı değiştirme eylemi de aynı sayfadan ulaşılabilir olmalıdır.

## Karar

Güncel hesap durumu değiştirmeye izin verirse bir Radix iletişim kutusu mevcut parolayı, yeni parolayı ve onayını alır. Parola yöneticileri için güncel ve yeni parola otomatik doldurma türleri işaretlenir. Arayüz etkin uzunluğu gösterir ve uyuşmayan onayı ağa göndermeden bildirir. Sunucu güncel politikayı ve mevcut parolayı tekrar doğrular.

## Sonuçlar

Başarılı işlem kutuyu kapatır, parola alanlarını kaldırır ve hesap güvenliğinde bir onay gösterir. Kullanıcı geçerli oturumuna devam eder.
