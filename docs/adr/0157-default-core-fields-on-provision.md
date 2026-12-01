# 0157 — Yeni kuruluşlarda standart alan paketi

Durum: Kabul edildi

## Bağlam

Yeni kuruluşta düzenleyiciden ilk alanı eklemek için standart alan paketinin etkin bir tercih kaydı gerekir.

## Karar

- Kuruluş oluşturulurken `core-fields` kimlikli ve `@wrongform/plugin-core-fields` paketli çekirdek sürüm `installed` durumundaysa etkin tenant tercihi aynı transaction'da yazılır.
- Alanlar mevcut eklenti yaşam döngüsü, tenant tercihi ve çalışma alanı izinleriyle çözülür. Ayarlardan sonradan kapatılabilir.
- Mevcut kuruluşlarda tercih, kuruluşun eklenti ayarından yönetilir.

## Sonuçlar

Standart kurulum yeni kuruluşta doğrudan kullanılabilir bir alan paleti sunar. Farklı kurulumlar kendi alan paketlerini seçebilir.
