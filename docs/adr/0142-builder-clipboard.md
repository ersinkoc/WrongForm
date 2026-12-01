# 0142 — Builder panosu

Durum: Kabul edildi

## Bağlam

Form fragment'ı kaynak formdan bağımsızdır. İfade adları kök veya repeat kapsamına bağlanabilir. Yapıştırma sırasında kapsam ve anahtar birlikte değişebilir.

## Karar

Pano v1, fragment köklerinin en yakın iki kaynak repeat kimliğini isteğe bağlı olarak saklar. Bilgi eksikse kök form kapsamında kabul edilir. Fragment, kaynak kapsamların şema ve alt ağaç yapısı doğrulandıktan sonra hedefe eklenir. Farklı kaynak repeat kapsamlarındaki aynı adlı alanlar hedefte ayrı anahtar alır.

Engine parser'ıyla kapsama göre başvuru çözümlenir. Seçim içindeki veri anahtarına bağlanan ifadeler, hedefte o alanın yeni adı ve kapsamını kullanır. İç repeat ve liste fonksiyonlarının kendi `$item` bağları korunur. Hedef kapsamdan ifade edilemeyen bir iç bağ varsa bütün yapıştırma reddedilir. Sözdizimi hatalı ifadeler ve seçim dışındaki başvurular özgün metinleriyle taşınır. Normal seçim node alt ağaçlarını taşır. Fragment açıkça değişken sağlarsa ad çakışmaları `_2` ve sonraki eklerle çözülür.

ClipboardEvent veri taşıyıcısında `application/vnd.wrongform.nodes+json` ve `text/plain` birlikte yazılır. Düz metin etiket listesidir. Tarayıcı erişimi, copy ve paste olaylarının sağladığı `DataTransfer` ile gerçekleşir.

## Sonuçlar

Ekleme ve varsa değişken işlemleri tek iyimser transaction olarak gönderilir. Kaynak fragment'ı ve hedefteki mevcut node'lar korunur.
