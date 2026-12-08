# ADR 0844 — İmzalı SAML yanıtından kuruluş oturumu aç

Durum: Kabul edildi

## Bağlam

Uygulama, bir kuruluşun doğrulanmış SAML kimliğini ayrı bir kullanıcı kimliği ve çalışma alanı izinlerine dönüştürür.

## Karar

Ana uygulama alanında SP metadata, giriş başlangıcı ve POST ACS uçlarını sun. ACS, aynı tarayıcı ve sağlayıcının tek kullanımlık durumunu tüketir, sertifikayla doğrulanan assertion'ı işler. Yeni SAML kimliği, kuruluşun doğrulanmış e-posta alanındaki hesabı eşler. Hesap, rol ve oturum tek kimlik işleminde güncellenir. Sadece etkin sağlayıcı ve rol ataması oturum açabilir.

## Sonuçlar

Başka tarayıcıdan gelen, tekrar kullanılan veya kuruluş kapsamını aşan SAML yanıtı giriş oluşturmaz. Mevcut MFA koşulu uygulanır. Sağlayıcıya özel kayıt açık assertion veya e-posta saklamaz.
