# 0230 — Tekrarlanan satırları sırala

Durum: Kabul edildi

## Bağlam

Formu dolduran kişi sonradan eklediği satırı cevaplarını yeniden yazmadan istediği sıraya alabilmeli.

## Karar

- Elle doldurulan kart ve tablo satırları yukarı ve aşağı taşıma düğmeleri sunar. Sınırdaki yönde hareket üretilmez. React satırın yeni konumunu DOM'a yerleştirdiği anda odak aynı satırın kullanılabilir taşıma düğmesine geçer. Sonraki klavye işlemi aynı animasyon karesinde çalışabilir.
- Motor bir satırı çocukları ve cevaplarıyla taşır, değişen konumları ve `$index` ifadelerini yeniden değerlendirir. Satırın istemci içi anahtarı sabit kalır. İfadeyle belirlenen gruplar kendi sırasını korur.
- Renderer değişmeyen alan durumunu korur. Aynı konumdaki, metinleri sabit ve hatasız satır alanlarını React tekrar çizmez. İfade içeren metinler ve değişen konumlar yeniden değerlendirilir.
- Satır eylemlerinin denetimleri, etiket ve sıra değişmediğinde yeniden çizilmez. Her grup kendi satır eylemlerini işler.
- 50 satırlı etkileşimlerde React Profiler ölçümü, `pnpm verify` içinde kapsama enstrümantasyonu kapalı tek Chromium worker'ıyla çalışır. Motor ve renderer testleri aynı kayıt sırasını doğrular.

## Sonuçlar

Gönderilen dizi yeni sırayı kullanır. Satır kimlikleri form şemasına veya cevaplara yazılmaz.
