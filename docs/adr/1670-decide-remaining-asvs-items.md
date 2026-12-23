# ADR 1670 — Kalan ASVS kararlarını 1.0 için bağla

Durum: Kabul edildi

## Bağlam

ADR 1663'ün ikinci grubundaki 14 gereksinim ürün veya güvenlik modeli kararı bekliyordu. Proje sahibi bunları 2026-12-23'te tek tek yanıtladı.

## Karar

1.0 öncesinde uygulanır:

- **14.3.3 (ve 14.3.1):** Adlandırılmış önizleme senaryoları, kullanıcı çıkış yapınca tarayıcıdan silinir. (P8-T16bm)
- **3.3.1:** Öneksiz eski çerez adları artık okunmaz. Bu adlarla açık kalan oturumlar yeniden giriş ister. (P8-T16bn)
- **6.3.3:** Yeni kuruluşlarda sahip ve yönetici rolleri için iki aşamalı doğrulama varsayılan olarak açık gelir. Kuruluş bunu değiştirebilir. (P8-T16bo)
- **11.2.2:** Kurulumun ana anahtarı, bakım modunda çalışan bir CLI komutuyla değiştirilebilir. (P8-T16bp)
- **3.5.4, 12.3.1, 12.3.3, 16.4.3:** Self-hosting rehberi ayrı form alan adını önerir, çok makineli kurulumda servisler arası TLS'yi zorunlu adım olarak yazar ve denetim kayıtlarının ayrı bir sisteme zamanlanmış aktarımını örnekler. (P8-T16bq)

Belgelenmiş kalan risk olarak kabul edilir:

- 3.3.3: OIDC ve SAML kanıt çerezleri dar adreslerini ve `__Secure-` önekini korur.
- 3.5.4, 12.3.1, 12.3.3, 16.4.3: varsayılan kurulumun davranışı değişmez.
- 5.2.2: genel dosya alanı tanınmayan biçimleri indirme olarak kabul eder.
- 5.4.3: ClamAV isteğe bağlı kalır.
- 6.2.12: sızdırılmış parola listesi sorgulanmaz.
- 6.3.3: diğer üyeler için iki aşamalı doğrulama kuruluşun seçimidir.
- 11.2.3: PAdES 2048 bit RSA sertifikalarını kabul eder.
- 11.4.2: eski parola özetleri bir sonraki başarılı girişte yenilenir.

## Sonuçlar

Kabul edilen maddeler ASVS'yi karşılamış sayılmaz ve envanterde açık görünmeyi sürdürür. 1.0 sürümü P8-T16bm…bq görevlerini bekler.
