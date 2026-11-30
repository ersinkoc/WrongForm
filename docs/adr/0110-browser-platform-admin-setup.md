# 0110 — Tarayıcıdan ilk platform yöneticisi kurulumu

Durum: Kabul edildi

## Bağlam

P1-T24, boş bir kurulumda ilk platform yöneticisinin tarayıcıdan oluşturulmasını ister. CLI arayüzü aynı geçişi zaten sağlar.

## Karar

- Operatör HTTP kurulumunu 32 baytlık rastgele anahtar dosyasıyla açar. Compose dosyayı ilk açılışta 0600 izinleriyle oluşturur.
- Tarayıcı anahtarı yalnız POST başlığında gönderir. Sunucu özeti sabit süreli karşılaştırır ve gönderilmiş origin'i denetler.
- HTTP platform rolüyle çalışır. CLI ve HTTP ilk hesabı aynı Postgres kilidi ve denetim işlemiyle oluşturur.
- İlk hesap oluşunca kurulum kapanır. Parola ile giriş ve MFA mevcut giriş ekranında tamamlanır.

## Sonuçlar

Kurulum anahtarı dosyası sunucu yeniden başlasa da korunur. Kullanılabilirliğini Postgres'teki ilk hesap belirler. SMTP ve public URL adımları P1-T24 kapsamında kalır.
