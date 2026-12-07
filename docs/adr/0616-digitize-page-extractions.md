# ADR 0616 — Sayfa çıkarımını doğrula ve tablo kökenlerini sakla

Durum: Kabul edildi

## Bağlam

Form dijitalleştirme sayfa başına işlenir. Bir tablo baskıda iki sayfaya bölünebilir ve sonraki yerleşim düzenlemesi her iki kaynağı gerektirir.

## Karar

VLD şeması alan tiplerini, sütunları ve normalleştirilmiş kutuları doğrular. Bir kutu pozitif alan kaplar ve sayfaya sığar. Yalnız bitişik sayfalardaki son ve ilk öğeler aynı tablo etiketi ve aynı sıradaki sütunlara sahipse birleşir. İki açık bölüm başlığı farklıysa parçalar ayrı tutulur. Birleşen tablonun kaynak sayfaları ve kutuları kayıtlı kalır.

## Sonuçlar

Çıkarım form önerisi ve baskı yerleşimi için aynı sıra ve kökeni taşır. Geçersiz model çıktısında üst katman yeniden deneme isteyebilir.
