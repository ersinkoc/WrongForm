# 0230 — Tekrarlanan satırları sırala

Durum: Kabul edildi

## Bağlam

Formu dolduran kişi sonradan eklediği satırı cevaplarını yeniden yazmadan istediği sıraya alabilmeli.

## Karar

- Elle doldurulan kart ve tablo satırları yukarı ve aşağı taşıma düğmeleri sunar. Sınırdaki yönde hareket üretilmez. Hareketten sonra odak aynı satırın kullanılabilir taşıma düğmesinde kalır.
- Motor bir satırı çocukları ve cevaplarıyla taşır, değişen konumları ve `$index` ifadelerini yeniden değerlendirir. Satırın istemci içi anahtarı sabit kalır. İfadeyle belirlenen gruplar kendi sırasını korur.
- Renderer değişmeyen alan durumunu korur. Aynı konumdaki, metinleri sabit ve hatasız satır alanlarını React tekrar çizmez. İfade içeren metinler ve değişen konumlar yeniden değerlendirilir.
- 50 satırlı etkileşimlerde React Profiler ile ölçüm yapılır. Motor ve renderer testleri aynı kayıt sırasını doğrular.

## Sonuçlar

Gönderilen dizi yeni sırayı kullanır. Satır kimlikleri form şemasına veya cevaplara yazılmaz.
