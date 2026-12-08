# ADR 0820 — Doğrulanmış OIDC hesabını eşle

Durum: Kabul edildi

## Bağlam

OIDC sağlayıcı ayarları güncellenebilir. Aynı `sub` farklı sağlayıcılar veya aynı sağlayıcıdaki OAuth istemcileri için farklı hesapları temsil edebilir. Bir sağlayıcının doğruladığı e-posta, mevcut WrongForm hesabının güvenli biçimde eşlenmesi için kuruluşun alan adı sahipliğiyle birlikte değerlendirilir.

## Karar

Kimlik anahtarını kuruluş, sağlayıcı kaydı, issuer, istemci ve doğrulanmış `sub` birleşiminin özeti olarak sakla. Hesap eşleme işleminde sağlayıcının etkinliğini ve revizyonunu yeniden doğrula. Bağlantı yoksa doğrulanmış e-posta iste. Mevcut hesapta aynı kuruluşun etkin ve doğrulanmış tam alan adı zorunlu olsun. Pasif hesap ve platform yöneticisi eşlemelerini reddet. Üyelik ile oturum tamamlanacak işlemde hesap ve bağlantıyı yaz.

## Sonuçlar

İstemci veya issuer değişikliği eski bağlantıyı yeniden kullanamaz. Eşzamanlı ilk girişlerde hesap ve bağlantı tekilleşir. Bir kimlik bağlantısı kendi başına kuruluş üyeliği veya oturum oluşturmaz.
