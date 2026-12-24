# ADR 1681: Hesabın ilk parolasını oluşturma

Durum: Kabul edildi

## Bağlam

Davetle eklenen üyenin hesabı parolasız açılır. Parola değiştirme mevcut parolayı ister, kurtarma ise parolasız hesaba bağlantı göndermez. Üye her girişte e-posta bağlantısı beklemek zorunda kalır.

## Karar

- `PUT /api/v1/me/password`, parolası olmayan hesaba ilk yerel parolayı yazar. Parolası olan hesapta 409 döner ve kayıt değişmez.
- İşlem CSRF kanıtı, MFA beklemeyen genel hesap oturumu ve son on dakikada yapılmış doğrulama ister. Geçiş anahtarı eklemeyle aynı kural geçerlidir.
- Kuruluş SSO oturumu parola oluşturamaz.
- Uzunluk, yaygın parola ve bağlam denetimleri parola değiştirmeyle ortaktır.
- Hesap kilitlenir. Eşzamanlı iki istekten yalnız biri yazar. Aynı işlemde `auth.password.created` denetim olayı oluşur.
- Durum yanıtı yalnız oluşturma mümkünken `canCreate: true` taşır. `available` alanının anlamı değişmez.

## Sonuçlar

- Üye ilk girişini e-posta bağlantısıyla yapar, sonra Hesap güvenliği sayfasında parola oluşturur.
- Kurtarma kuralları değişmez. Parolasız hesap için kurtarma kapalı kalır.
