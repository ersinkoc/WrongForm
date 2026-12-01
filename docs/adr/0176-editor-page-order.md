# 0176 — Sayfaları şeritte sırala

Durum: Kabul edildi

## Bağlam

Sayfa sırası, formun varsayılan doldurma yolunu belirler. Formu düzenlerken bu sıra etiket şeridinden değiştirilebilmelidir.

## Karar

Düzenleme yetkisi ve en az iki sayfa olduğunda sayfa şeridi DragKit tutamaçları gösterir. Klavye ve işaretçi aynı hedef vurgusunu ve tek `page.move` işlemini kullanır. Escape işlemi iptal eder. Şerit sığmadığında satıra sarılır.

## Sonuçlar

Etkin sayfa, içerik ve koşullu hedefler sayfa kimliklerini korur. Sıra değişikliği taslak geçmişinden geri alınır.
