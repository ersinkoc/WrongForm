# ADR 0842 — SAML girişini tarayıcı ve sağlayıcı sürümüne bağla

Durum: Kabul edildi

## Bağlam

Kimlik sağlayıcısı imzalı yanıtı tarayıcıdan farklı sitedeki ACS adresine POST eder. Giriş durumu birden çok API örneğinden yalnız bir kez kabul edilmelidir.

## Karar

Beş dakikalık kuruluş durum kaydı, RelayState ve tarayıcı kanıtının özetlerini, başlatılan isteği, etkin sağlayıcı sürümünü ve yönetim dönüş yolunu tutar. ACS doğrulamasından önce eşleşen kayıt atomik olarak tüketilir. Sağlayıcı yapılandırması, açık imza sertifikaları ve rol eşleme kuralları ayrı kuruluş tablosunda tutulur. Tarayıcı kanıtı yalnız ilgili ACS yolunda, Secure ve HttpOnly işaretleriyle cross-site POST için taşınır.

## Sonuçlar

Tekrar oynatılan, yanlış tarayıcıdan gelen, süresi dolan veya sağlayıcı ayarı değişen giriş denemesi oturum açamaz. Çekirdek durum kaydı imzalı assertion veya kişisel SAML claim saklamaz.
