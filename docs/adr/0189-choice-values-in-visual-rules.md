# 0189 — Görsel kurallarda seçenek etiketiyle karşılaştır

Durum: Kabul edildi

## Bağlam

Bir seçenekli alanın görünen etiketi ve kaydedilen değeri farklı olabilir. Kural yazarken form sahibinin bu değeri bilmesi gerekmez.

## Karar

- Karşılaştırılan alan statik tek seçim seçenekleri sunuyorsa görsel editör değer girişinde seçenek etiketlerini gösterir. İfade seçilen seçeneğin kararlı değerini kullanır.
- Mevcut geçerli karşılaştırma seçeneği seçili gelir. Listeden çıkarılmış değer, yeni bir seçim yapılana kadar mevcut ifadede korunur.
- Serbest metin ve başka alan türleri mevcut tiplerine göre düzenlenir. Dinamik seçenek kaynakları bu denetimin kapsamı dışında kalır.

## Sonuçlar

Bir seçenek etiketi değiştiğinde ona bağlanan form kuralı aynı değeri kullanmaya devam eder.
