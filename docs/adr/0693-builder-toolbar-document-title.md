# ADR 0693 — Editör üst çubuğunda form adını görünür tut

Durum: Kabul edildi

## Bağlam

AI araçları açıkken Türkçe masaüstü başlığı 1.440 pikselde tek harfe kadar kısalıyor. Görünümler ve taslak eylemleri form adıyla aynı satırın genişliğini kullanıyor.

## Karar

Orta ve geniş ekranlarda AI araçları varsa form adı ile taslak eylemleri ilk satırda bulunur. Sığışmanın zorlaştığı genişliklerde görünüm sekmeleri kendi satırına geçer. Masaüstünde sekme grubu doğal genişliğinde kalır.

## Sonuçlar

Form adı, yayın eylemi ve görünüm sekmeleri erişilebilir kalır. Yan panellerin konumu, mevcut üst çubuk ölçümüyle yeni yüksekliği izler.
