# 0214 — İfade menüsünden tuvalde alanı göster

Durum: Kabul edildi

## Bağlam

WFX menüsü alanın görünen adını ve anahtarını gösterir. Uzun formlarda kullanıcı bu adı tuvalde ilgili kartla eşleştirebilmelidir.

## Karar

- Alan önerileri kararlı node kimliğini taşır. Gösterilen ad ve ifadeye eklenen anahtar ayrı kalır.
- İşaretçi veya klavye bir alan önerisine geldiğinde tuvalde o karta kesikli çerçeve çizilir. Aynı sayfadaki birden çok alan aynı etiketi kullansa da yalnız ilgili kart vurgulanır.
- Öneriden çıkışta, menü kapanışında veya ifade paneli kapatıldığında vurgu temizlenir. Sayfa ve kart seçimi değişmez. Vurgu taslak işlemine dönüşmez.

## Sonuçlar

Bu gösterim tuvaldeki kartlara uygulanır. Diğer sayfalardaki öneriler normal biçimde eklenebilir.
