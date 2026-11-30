# 0050 — Test eklenti kayıt bağlamı

Durum: Kabul edildi

## Bağlam

Kaynak eklenti setup'ı üretim yükleyicisinden önce conformance testine girebilir. Katkı ve izin denetimi iki ortamda aynı kalmalıdır.

## Karar

Kaynak manifestten dağıtım manifesti üreten ortak kernel yardımcısı kullan. Testte dört entry'yi izin proxy'si arkasında çalıştır ve katkıları kaydet. Ağ ve HTTP sunucusu gerektiren setup etkileri kayıt sınırında kalır.

## Sonuçlar

Testler eklenti kaydı ve sahipliğini paketleme öncesi doğrular. Test bağlamı uygulama sunucusundan bağımsız çalışır.
