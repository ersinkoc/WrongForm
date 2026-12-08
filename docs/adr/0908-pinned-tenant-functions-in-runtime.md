# ADR 0908 — Form oturumunun sabit fonksiyonlarını tarayıcıda çalıştır

Durum: Kabul edildi

## Bağlam

Tarayıcıdaki form motoru, sunucunun kullandığı değişmez fonksiyon sürümlerini aynı girdilerle değerlendirmelidir.

## Karar

Oturum doğrulandıktan sonra yalnız yayımlanmış formun kilidine giren fonksiyon kaynağı JSON bootstrap'a eklenir. HTML ve eklenti bootstrap kancası kaynak taşımaz. Tarayıcı adaptörü bu demet varsa QuickJS-WASM'i yükler.

## Sonuçlar

Yayımlanmış fonksiyon kaynakları ilgili formu açabilen katılımcı tarafından görülebilir. Yönetim taslakları ve kullanılmayan kaynaklar erişim kapsamı dışında kalır.
