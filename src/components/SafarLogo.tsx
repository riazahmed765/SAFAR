import React from 'react';
import {Image} from 'react-native';
export default function SafarLogo({size=54}:{size?:number}){return <Image source={require('../../assets/images/safar-logo.png')} accessibilityLabel="SAFAR سفر" style={{width:size,height:size,borderRadius:size*.2}} resizeMode="contain"/>;}
