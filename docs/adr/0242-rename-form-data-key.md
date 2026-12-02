# 0242 — Form alanının veri anahtarını değiştir

Durum: Kabul edildi

## Bağlam

Alan etiketi formu dolduran kişiye gösterilir. Entegrasyonlar ve WFX ise ayrı bir veri anahtarı kullanır.

## Karar

- Genel alan ayarları cevap ve tekrar anahtarını düzenler. Yeni ad şema kurallarına ve aynı bağlamdaki tekilliğe uymalıdır.
- Çözülen doğrudan WFX başvuruları aynı taslak işleminde güncellenir. Form kökü, tekrar öğesi ve üst tekrar bağlamı kendi kapsamını korur. Metin içindeki ifadeler de başvuruyu izler.
- Düzenleme öncesi ve sonrası motor tanılamaları karşılaştırılır. Kayıt yeni bir bozuk başvuru veya başka şema hatası üretirse revizyon ilerlemez.
- Daha önce yayımlanmış formda dialog bir sonraki yayının yeni anahtarı kullanacağını belirtir. Eski yayımlanmış şema kendi anahtarını taşır.

## Sonuçlar

Anahtar ve güncellenen başvurular birlikte geri alınabilir.
