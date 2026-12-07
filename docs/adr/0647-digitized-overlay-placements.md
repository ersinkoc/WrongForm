# ADR 0647 — PDF kaynak kutularından doğrulanabilir yerleşim

Durum: Kabul edildi

## Bağlam

Kağıt taramasındaki kutular sayfanın oranını taşır. Oluşan formda etiketler ve alan anahtarları sonradan değişebilir.

## Karar

Saklanan öneride tekil etiket, tip ve sürümle bulunan alan, güncel taslakta aynı kimlik ve tip sürümüyle aranır. Hassas, basımda gizli, tekrar içindeki, silinmiş ve belirsiz alanlarda otomatik bağ oluşturulmaz. Onaylı PDF sağlayıcısının görünür sayfa ölçüleri kutuları fiziksel puanlara çevirir.

## Sonuçlar

Kullanıcı önerilen kutuları belge düzenleyicide inceleyebilir. Diğer alanları ve kutuları elle yerleştirebilir. İşlem belge şablonu yayımlamaz.
