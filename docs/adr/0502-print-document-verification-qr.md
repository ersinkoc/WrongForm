# ADR 0502 — PDF altbilgisinde belge doğrulama QR'ı

Durum: Kabul edildi

## Bağlam

Basılan doğrulama adresi, özel depoya alınan PDF'nin kayıt koduyla eşleşmelidir. Chromium altbilgisi ağ erişimi olmadan çizilir.

## Karar

İşçi, QR etkinse yayınlanmış ayardaki belge için rastgele Crockford kodunu baskıdan önce oluşturur. Kurulumun güncel kökenine göre `/v/:verifyCode` adresini üretir. QR dört modüllük sessiz kenarla gömülü SVG olarak sağ alt köşeye basılır. Alt kenar boşluğu en az 32 mm olur.

Yayım işlemi nihai baytların özetini, dosya kaydını ve aynı kodu özel depo yazımından önce tek veritabanı işleminde bağlar. Kod çakışırsa işlem geri alınır ve kuyruk yeni kodla yeniden üretir. Hazır iş, yeniden yayımlanmaz.

## Sonuçlar

QR etkin belgelerin baytları kendi doğrulama adresine bağlıdır. QR kapalıysa aynı girdinin deterministik çıktısı korunur.
