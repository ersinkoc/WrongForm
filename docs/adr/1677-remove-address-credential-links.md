# ADR 1677: Adresinde kanıt taşıyan eski bağlantıları kaldır

Durum: Kabul edildi

## Bağlam

Giriş, davet, taslak devamı, onay, takip ve düzeltme bağlantıları kanıtı adres parçasında taşır (ADR 1188-1194, 1545). Önceki biçimler 18 işlemle korunuyordu. Bu işlemlerde kanıt istek adresinde olduğu için vekil ve erişim kayıtlarına yazılabilir (ASVS 14.2.1). İlk yayımlanan sürüm olan 0.9.0 eski biçimde bağlantı üretmez. Proje sahibi kaldırmayı 2026-12-23'te onayladı.

## Karar

- `/a/{token}`, `/s/{token}`, `/e/{token}` ve `/r/{token}` belgeleri kaldırılır.
- `/api/public/v1/actions`, `/tracking` ve `/edit` aileleri ile `/api/v1/invitations/{token}/accept` ve `/api/v1/auth/magic-link/{token}` kaldırılır.
- Güncel uçların adları, kanıtları, süreleri ve hız sınırları değişmez.
- `tooling/security/http-contract.ts` listesinde 12 işlem kalır: sağlayıcı geri dönüşleri, belge doğrulama, kodlu form bağlantısı ve imzalı indirmeler.

## Sonuçlar

- 0.9.0 öncesi geliştirme sürümlerinden kalan bağlantılar 404 döner. Kullanıcı yeni bağlantı ister.
- Yol biçimini kullanan API istemcileri `Authorization: Bearer` başlığına geçer.
- Yeni bir işlem kanıtı adreste kabul ederse CI durur.
