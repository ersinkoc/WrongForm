# 0088 — Platform tenant kurulumu

Durum: Kabul edildi

## Bağlam

Bir tenant ilk istekte tutarlı üyelik ve çalışma alanı verisiyle açılmalıdır. Kurulum bir yönetim oturumunun tenant seçiminden önce çalışır.

## Karar

Platform HTTP kimliği, platform yöneticisi kaydını ve oturumdaki tamamlanmış MFA'yı doğrular. Tenant oluşturma, aktif bir sahip kullanıcısı ve üyeliğe izin veren bir plan ister. Tek platform transaction'ı tenant, beş sistem rolü, kök çalışma alanı, sahip üyeliği ve iki outbox olayını yazar.

Plan ve tenant oluşturma başarılı yanıtını aktör ve işlem kapsamındaki idempotency kaydına 24 saat yazar. Eşzamanlı aynı anahtar tek sonuç üretir. İstek gövdesinin özeti anahtarın başka bir oluşturma için kullanılmasını önler.

## Sonuçlar

Kurulum hatası tüm başlangıç kayıtlarını ve event'leri geri alır. Yeni tenant üye profilinde görünür ve olağan oturum akışıyla seçilebilir.
