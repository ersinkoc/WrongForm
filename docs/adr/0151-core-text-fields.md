# 0151 — Tek ve çok satırlı metin alanları

Durum: Kabul edildi

## Bağlam

Metin denetimleri, tarayıcı girişini ve sunucu doğrulamasını aynı alan tanımına bağlar.

## Karar

- Tek satırlı alan satır sonlarını boşlukla değiştirir. Büyük harf ve küçük harf dönüşümleri JavaScript'in standart Unicode dönüşümlerini, başlık dönüşümü StrKit'i kullanır. Maske, StrKit'in `#` yer tutucusunu kullanır. Yazarken imleç ve girilen metin korunur, odak ayrıldığında normalleştirilmiş değer gösterilir. Maskeye sığmayan giriş saklanır ve doğrulama hatası gösterilir.
- Çok satırlı alan satır sonlarını LF'ye dönüştürür. Otomatik büyüme seçildiğinde denetim içerikle büyür ve başlangıç satır sayısını korur.
- Karakter sınırı UTF-16 birimlerine göre kontrol edilir. Yalnız boşluk içeren değer boş sayılır. İki tip de ortak renderer'ın denetim kimliğiyle açıklama ve hata özniteliklerini kullanır.

## Sonuçlar

İlk iki metin tipi aynı sunucu ve tarayıcı şemasını kullanır. Diğer temel, seçim ve tarih tipleri fazdaki ana görevde kalır.
