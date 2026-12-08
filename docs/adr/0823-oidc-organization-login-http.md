# ADR 0823 — Kuruluş SSO giriş uçları

Durum: Kabul edildi

## Bağlam

OIDC sağlayıcı eklentisi doğrulanmış claim'leri döndürür. HTTP katmanı sağlayıcı yapılandırmasını seçer, tarayıcı ve revizyon kanıtını tüketir ve kuruluş oturumunu üretir.

## Karar

Etkin sağlayıcı adlarını kuruluş slug'ıyla göster. Başlangıç isteğini kurulumun giriş origin'ine bağla. Beş dakikalık tarayıcı kanıtını sağlayıcı geri çağrı yoluna özgü HttpOnly cookie ile taşı. Metadata ve token isteklerini yalnız HTTPS, etkin sağlayıcı origin'leri, doğrulanmış açık IP ve yönlendirmesiz taşıyıcıya ver. Doğrulama sonrası hesabı, üyeliği ve oturumu tek işlemde kaydet. MFA bekleyen oturumu mevcut doğrulama ekranına gönder.

## Sonuçlar

Başarılı yönlendirme yalnız yerel yönetim yoluna gider. Hatalı veya tekrarlanan geri çağrı oturum üretmez. Sağlayıcı devre dışı, değiştirilmiş veya geçici olarak ulaşılamaz durumdaysa kullanıcı diğer giriş yöntemlerini kullanabilir.
