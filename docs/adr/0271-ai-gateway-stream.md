# ADR 0271 — Tenant AI gateway akışı

- Durum: Kabul edildi
- Tarih: 2026-12-02

## Bağlam

Sağlayıcı eklentileri farklı akış protokolleri kullanır. Builder'ın araç, metin ve kullanım parçalarını tek biçimde tüketmesi gerekir.

## Karar

Gateway tam katkı adıyla tenant'ta etkin sağlayıcıyı seçer ve config şemasını doğrular. İstek hazırlığı ve kota rezervasyonu sağlayıcı çağrısından önce tamamlanır. Sağlayıcı metin ve araç parçalarını akıtır. Toplam token sayaçları birikimlidir. Gateway en son ölçümü rezervasyona ve ardından istemciye verir.

İptal, tüketicinin erken ayrılması, eksik bitiş veya sağlayıcı hatası rezervasyonu sonuçlandırır. Sağlayıcı hata metni istemciye taşınmaz.

## Sonuçlar

Çağrı için tenant, sağlayıcı ve model açıkça eşlenir. Tek bitiş ve kullanım sonucu elde edilir. Sahte sağlayıcı ağ erişimsiz test edilir. Kalıcı kota, fiyat ve güvenilir sağlayıcı konfigürasyonu P2-T16b ile bağlanır.
