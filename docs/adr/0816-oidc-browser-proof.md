# ADR 0816 — OIDC çağrısını tarayıcıya ve sağlayıcıya bağla

Durum: Kabul edildi

## Bağlam

OIDC geri çağrısının doğrulanması girişin başlatıldığı tarayıcıya, etkin kuruluşa ve sağlayıcının aynı yapılandırma sürümüne bağlanmalıdır.

## Karar

Rastgele state, nonce, PKCE doğrulayıcısı ve tarayıcı kanıtı her giriş için üretilir. State kuruluş için bir yönlendirme ipucu taşır. Sunucu state ve tarayıcı kanıtının özetlerini, PKCE doğrulayıcısının kuruluş ve sağlayıcıya bağlı şifreli zarfını ve yalnız yönetim içi dönüş yolunu saklar.

Doğru kuruluş, sağlayıcı sürümü, tarayıcı kanıtı ve beş dakikalık pencere tek SQL işleminde tüketilir. Sağlayıcıyla ağ çağrısı bu işlem tamamlanınca yapılır. Tüketilen kanıtın yeniden kullanımı reddedilir.

## Sonuçlar

OIDC protokol katmanı tek kullanımlık nonce ve PKCE malzemesini doğrulanmış geri çağrıdan alabilir.
