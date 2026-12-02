# 0215 — Görsel kural gruplarını iç içe düzenle

Durum: Kabul edildi

## Bağlam

Bir form kuralı bir dizi koşul ile bu dizinin içinde alternatif cevaplar içerebilir. Kural düzenleyicisi bu yapıyı ve terslemeyi görsel olarak sunar.

## Karar

- Görsel kural ana grup ve en fazla bir iç grup seviyesini gösterir. Her grup tüm koşulları veya herhangi bir koşulu eşleştirir. Tek koşul ve grup sonucu bir kez terslenebilir.
- Dış katmana göre açıkça parantezlenmiş iç gruplar, aynı bağlaç kullanıldığında da yeniden açılır. WFX parser'ın isteğe bağlı parantez bilgisi normal AST'yi değiştirmez.
- Bir gruptan son ikinci koşul kaldırıldığında kalan koşul grubun terslemesini de yüklenerek gösterilir. İfade görünümü daha derin grupları ve görsel alt kümeye uymayan WFX'i düzenler.

## Sonuçlar

Görülen kurallar tek taslak işlemiyle kaydolur. Önizleme ve yayın aynı WFX değerlendirmesini kullanır.
