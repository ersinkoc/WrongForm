# 0106 — İlk platform yöneticisinin CLI ile oluşturulması

Durum: Kabul edildi

## Bağlam

İlk kurulum boş kullanıcı tablosundan başlayabilir. Aynı kurulum komutu eşzamanlı çalıştırılabilir ve daha önce normal kullanıcı hesapları oluşturulmuş olabilir.

## Karar

Kurulum komutu migration uygulanmış veritabanında platform rolüyle çalışır. Bir transaction kilidi, ilk yönetici kontrolünü ve hesap yazımını sıraya alır. Mevcut kullanıcı kaydı korunur. Yeni hesap scrypt özetiyle ve sistem aktörlü denetim satırıyla aynı transaction'da yazılır.

Kurulum binarisi PostgreSQL adaptörünü sunucunun CLI girişine bağlar. Bağlantı URL'si bir dosyadan, parola stdin'den alınır. CLI başarılı işlemde hesap kimliğini yazar. Kurulum hesabı mevcut parola ve MFA giriş akışını kullanır.

## Sonuçlar

Eşzamanlı denemelerde en fazla bir ilk yönetici yazılır. Denetim yazılamazsa hesap yazımı geri alınır.
