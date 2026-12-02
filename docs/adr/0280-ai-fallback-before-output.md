# ADR 0280 — İlk çıktıdan önce AI yedek modeli

Durum: Kabul edildi

## Bağlam

Tenant aynı sağlayıcı katkısı içinde bir yedek model seçebilir. İki modelin parçalarını tek yanıtta birleştirmek hatalı araç ve metin sonucuna yol açar.

## Karar

Birincil sağlayıcı denemesi ilk çıktıdan önce hata verirse farklı yedek model bir kez denenir. Aynı hazırlanmış istek kullanılır. Her model için kota ayırma ve muhasebe ayrıdır. İptal, yapılandırma veya kota hatası ek çağrı başlatmaz.

## Sonuçlar

İstemci tek modelden çıktı alır. Birincil denemenin bildirdiği kullanım kendi makbuzunda korunur. Yedek model için kota yeniden doğrulanır.
