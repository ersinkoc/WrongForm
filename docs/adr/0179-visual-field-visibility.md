# 0179 — Alan görünürlüğünü görsel olarak düzenle

Durum: Kabul edildi

## Bağlam

Form motoru koşullu görünürlüğü çalıştırıyor. Yaygın bir koşulu oluşturmak için düzenleyenin ifade sözdizimini bilmesi gerekmemelidir.

## Karar

- Alan ayarlarının Mantık sekmesi görünürlüğü `Her zaman`, `Gizli` veya `Koşula bağlı` olarak düzenler. İlk görsel alt küme aynı formdaki kök kapsamdan bir alanı, tek bir karşılaştırmayı ya da boşluk denetimini ve gerekiyorsa değeri seçtirir.
- Sayısal alanlar eşitlik ve sıralama, metin ve boolean alanlar eşitlik sunar. Boşluk denetimi ilgili standart işlev etkinse görünür. Koşullar ortak parser ve printer ile okunur ve yazılır. Diğer ifadeler görsel denetimde salt okunur gösterilir.
- Uygulamadan önce aday şema form motoruyla analiz edilir. Kaydedilen koşul standart `node.set` işlemidir ve geri alınır.

## Sonuçlar

Koşul tasarımda gizli durum olarak, önizlemede gerçek alan görünürlüğü olarak çalışır. İfade düzenleyici ve gruplama ana faz görevinde kalır.
