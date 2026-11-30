# 0058 — Tasarım token'ları ve tenant tema kapsamı

Durum: Kabul edildi

## Bağlam

Admin ve doldurma arayüzleri ortak bir tasarım sistemi kullanır. Tema önizlemeleri bağımsız tenant token'larını iç içe bir arayüzde gösterebilir.

## Karar

Token'ları `--wf-` CSS özel özellikleri olarak yayımla. Açık, koyu ve sistem modunu kapsam kökünde seç. Tenant renkleri için hex, boyutlar ve stil seçenekleri için vld ile kapalı değer listeleri uygula. Kapsam kökü önceki tenant override'larını sıfırlar.

## Sonuçlar

Tema kendi kökü içinde hesaplanır. Faz 3, tema düzenleyicisinden aynı renk ve stil seçeneklerini aktarabilir. CSS sistem tercihi ve azaltılmış hareketi tarayıcıda uygular.
