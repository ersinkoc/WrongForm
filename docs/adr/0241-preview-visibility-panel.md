# 0241 — Önizlemede görünürlüğü açıkla

Durum: Kabul edildi

## Bağlam

Form tasarımcısı deneme cevaplarıyla bir alanın neden göründüğünü veya gizlendiğini inceleyebilmelidir.

## Karar

- Önizlemedeki Neden? dialogu etkin alanları ve grupları listeler. Gizli alanlar seçilebilir. Tekrar örnekleri görüntülenen satır numarasıyla ayrılır.
- Seçilen alan için motorun görünürlük sonucu, WFX koşulu ve doğrudan cevap bağımlılıkları gösterilir. İfade sonucu açık olup ebeveyn gizliyse sayfa veya bölüm etkisi belirtilir. Yalnız tasarımda yer alan alanın görünüm ayarı gösterilir.
- İsteğe bağlı değerlendirme adımları açıldığında alt ifade sonuçları ve çalışmayan dallar görünür. Dialog testi ve taslağı değiştirmez. Yeniden açıldığında o anki cevapları okur.

## Sonuçlar

Test senaryosu yükleme ve normal form gezinmesi aynı görünürlük açıklamasını kullanır.
