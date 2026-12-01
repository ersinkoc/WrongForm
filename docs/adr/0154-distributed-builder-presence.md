# 0154 — Süreçler arası düzenleyici presence

Durum: Kabul edildi

## Bağlam

Düzenleyici, bir formu açık tutan üyelerin görünümünü ve seçimini paylaşır. Birden çok API süreci aynı formu sunabilir. PostgreSQL bildirim kanalı veritabanı bağlantılarına açıktır.

## Karar

- Üyelik yalnızca başarılı `join` sonrasında başlar. Uygulama bağlantı kimliğini ve oturum sahibinin görünen adını belirler. Formun okuma yetkisi güncellemede, yenilemede ve teslimde yeniden denetlenir.
- Süreçler `wf_presence` üzerinde mevcut `SecretKeyRing` ile şifrelenmiş, en çok 6 KiB olay paylaşır. Ayrı bir anahtar adresi bu olayları diğer uygulama sırlarından ayırır. Form ve kuruluş kimlikleri, zaman sınırı ve kullanıcıya gösterilecek metadata şifreli gövdenin içindedir.
- Bağlantı başına kayan bir saniyede en çok 10 seçim güncellemesi kabul edilir. Her güncelleme en çok 64 öğeyi kapsar. İstemciye en çok 256 üye gönderilir.
- Yerel üye 4 saniyede bir yenilenir. Ayrılma bildirimle iletilir, kayıp bildirim veya süreç kesintisinde son teslim edilen uzak kayıt en geç 10 saniyede sona erer. İlk katılımda bilinen liste görünür, uzaktaki diğer üyeler yenilemeyle gelir.

## Sonuçlar

Presence için yeni tablo, harici hizmet veya kalıcı kullanıcı verisi gerekmez. Taslak işlemleri PostgreSQL'deki kalıcı geçmişten eşitlenmeye devam eder.
