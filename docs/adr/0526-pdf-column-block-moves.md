# ADR 0526 — PDF sütunları arasında blok taşıma

Durum: Kabul edildi

## Bağlam

Tasarımda bir bloğu başka sütuna almak için silip yeniden oluşturmak, biçimin ve alt blokların kaybolmasına yol açar.

## Karar

Sütun ayarları, aynı gruptaki sütunları ve içlerindeki blokları yan yana gösterir. Blok sürükleme hedefi bir diğer blok veya boş sütun olabilir. Klavyeyle aynı işlem blok ayarındaki hedef sütun seçicisinden yapılabilir. Taşıma şablona tek değişiklik olarak uygulanır.

## Sonuçlar

Blok, koşulları ve alt gruplarıyla taşınır. Sütun oranları ve diğer gruplar korunur. İzin verilen blok sayısı aşılırsa taşıma uygulanmaz.
