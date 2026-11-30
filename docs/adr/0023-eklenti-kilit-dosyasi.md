# 0023 — Eklenti kilit dosyası

Durum: Kabul edildi

## Bağlam

Konfigürasyon kurulu paketleri seçer. Güven seviyesi ve izinler, paketin kendi beyanından bağımsız olarak doğrulanmalıdır.

## Karar

Sürümlü kilit dosyası eklenti kimliği başına paket, sürüm, güven seviyesi ve onaylanmış izinleri taşır. Çekirdek kurulumları sunucunun paket listesiyle ayrıca eşleştirilir. Dağıtım girdilerinin hash'leri keşif sırasında doğrulanır.

## Sonuçlar

Keşif paketi çalıştırmadan doğrulanmış manifest ve izin kümesi üretir. Platform hatası kurulum bazında döner. Çekirdek hatası veya okunamayan kilit dosyası açılışı reddeder.
