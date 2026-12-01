# 0180 — Standart form fonksiyonlarını kurulumda hazırla

Durum: Kabul edildi

## Bağlam

WFX standart fonksiyonları `core-functions` eklentisinden geliyor. Paket standart imajda yokken yeni kuruluşun görsel koşullarında boşluk denetimi kullanılamıyor.

## Karar

- Standart imaj, `core-functions` sürümünü mevcut kurulum kilidinde paketler. Kurulu çekirdek paket yeni kuruluşun varsayılan eklenti tercihini oluşturur.
- `seed-demo` mevcut demo kuruluşunda daha önce kurulmamış standart form eklentisi tercihlerini tamamlayabilir. Kayıtlı açık veya kapalı tercihler korunur.
- Editör, katalog ve yayın aynı tenant kayıtlarını kullanır. Eklenti tercihleri diğer mevcut kuruluşlarda eklenti ayarından yönetilir.

## Sonuçlar

Standart kurulumda sunucu doğrulaması ve tarayıcı önizlemesi `isEmpty` ve `isFilled` dahil ortak WFX çağrılarını kullanır.
