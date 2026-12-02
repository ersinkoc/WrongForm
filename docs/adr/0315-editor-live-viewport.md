# ADR 0315 — Editör eyleminde geçerli ekran ölçüsünü kullan

Durum: Kabul edildi

## Bağlam

Tarayıcı dar genişliği uygular ve media query değişiklik olayını daha sonra teslim edebilir. O aralıkta bir alan seçilirse editörün son render'ı geniş düzeni gösterebilir.

## Karar

Alan seçimi, palet kısayolu ve hedef alana gitme eylemleri çalışırken geçerli media query sonucunu okur. Yerleşim görünümünün yeniden çizimi mevcut aboneye bağlı kalır.

## Sonuçlar

Ekran daralınca ilk alan seçimi ayar panelini açar. Tarayıcı kabul testi media query olayını geciktirerek geçişi sınar.
